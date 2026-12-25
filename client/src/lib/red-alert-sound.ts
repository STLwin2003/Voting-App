let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let compressor: DynamicsCompressorNode | null = null;
const previewTimers = new Set<number>();
let previewActive = false;
let sessionToken = 0;

interface ActiveSoundHandle {
  stop: () => void;
}
const activeHandles = new Set<ActiveSoundHandle>();

function clampVolume(volumePct = 70): number {
  if (!Number.isFinite(volumePct)) return 0.7;
  return Math.max(0, Math.min(100, volumePct)) / 100;
}

function getOrCreateContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx || audioCtx.state === "closed") {
    try {
      audioCtx = new Ctor();
      compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-14, audioCtx.currentTime);
      compressor.knee.setValueAtTime(16, audioCtx.currentTime);
      compressor.ratio.setValueAtTime(6, audioCtx.currentTime);
      compressor.attack.setValueAtTime(0.004, audioCtx.currentTime);
      compressor.release.setValueAtTime(0.18, audioCtx.currentTime);

      masterGain = audioCtx.createGain();
      // Calibrated ceiling (~0.62) so 100% sounds commanding without ear fatigue or clipping.
      masterGain.gain.setValueAtTime(0.45, audioCtx.currentTime);
      masterGain.connect(compressor);
      compressor.connect(audioCtx.destination);
    } catch {
      audioCtx = null;
      masterGain = null;
      compressor = null;
      return null;
    }
  }
  return audioCtx;
}

function applyMasterVolume(volumePct: number): GainNode | null {
  const ctx = audioCtx;
  if (!ctx || !masterGain) return null;
  const target = clampVolume(volumePct) * 0.62;
  masterGain.gain.cancelScheduledValues(ctx.currentTime);
  masterGain.gain.setTargetAtTime(Math.max(0.0001, target), ctx.currentTime, 0.02);
  return masterGain;
}

function clearPreviewTimers(): void {
  for (const id of previewTimers) {
    window.clearTimeout(id);
  }
  previewTimers.clear();
  previewActive = false;
}

export function isAlertAudioUnlocked(): boolean {
  return Boolean(audioCtx && audioCtx.state === "running");
}

export function isPreviewSirenPlaying(): boolean {
  return previewActive;
}

export async function unlockAlertAudio(): Promise<boolean> {
  const ctx = getOrCreateContext();
  if (!ctx) return false;
  if (ctx.state === "running") return true;
  try {
    await ctx.resume();
    return (ctx.state as AudioContextState) === "running";
  } catch {
    return false;
  }
}

export function stopAllAlertAudio(): void {
  sessionToken += 1;
  clearPreviewTimers();
  for (const handle of activeHandles) {
    handle.stop();
  }
  activeHandles.clear();
}

/**
 * Plays a rich dual-oscillator filtered horn sweep resembling a military / facility klaxon.
 */
function scheduleSirenSweep(
  ctx: AudioContext,
  destination: AudioNode,
  opts: {
    startTime: number;
    duration: number;
    freqStart: number;
    freqMid: number;
    freqEnd: number;
    filterStart: number;
    filterPeak: number;
    filterEnd: number;
    gainPeak: number;
    wave?: OscillatorType;
    detuneCents?: number;
  },
): void {
  const oscA = ctx.createOscillator();
  const oscB = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();

  const wave = opts.wave ?? "sawtooth";
  const detune = opts.detuneCents ?? 7;

  oscA.type = wave;
  oscB.type = "triangle";
  oscA.detune.setValueAtTime(-detune, opts.startTime);
  oscB.detune.setValueAtTime(detune, opts.startTime);

  const midTime = opts.startTime + opts.duration * 0.48;
  const endTime = opts.startTime + opts.duration;

  oscA.frequency.setValueAtTime(opts.freqStart, opts.startTime);
  oscA.frequency.exponentialRampToValueAtTime(opts.freqMid, midTime);
  oscA.frequency.exponentialRampToValueAtTime(opts.freqEnd, endTime);

  oscB.frequency.setValueAtTime(opts.freqStart * 0.5, opts.startTime);
  oscB.frequency.exponentialRampToValueAtTime(opts.freqMid * 0.5, midTime);
  oscB.frequency.exponentialRampToValueAtTime(opts.freqEnd * 0.5, endTime);

  filter.type = "lowpass";
  filter.Q.setValueAtTime(2.8, opts.startTime);
  filter.frequency.setValueAtTime(opts.filterStart, opts.startTime);
  filter.frequency.exponentialRampToValueAtTime(opts.filterPeak, midTime);
  filter.frequency.exponentialRampToValueAtTime(opts.filterEnd, endTime);

  env.gain.setValueAtTime(0.0001, opts.startTime);
  env.gain.linearRampToValueAtTime(opts.gainPeak, opts.startTime + Math.min(0.045, opts.duration * 0.14));
  env.gain.setValueAtTime(opts.gainPeak * 0.92, Math.max(opts.startTime + 0.05, endTime - 0.07));
  env.gain.exponentialRampToValueAtTime(0.0001, endTime);

  oscA.connect(filter);
  oscB.connect(filter);
  filter.connect(env);
  env.connect(destination);

  let stopped = false;
  const handle: ActiveSoundHandle = {
    stop: () => {
      if (stopped) return;
      stopped = true;
      try {
        const now = ctx.currentTime;
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
        oscA.stop(now + 0.035);
        oscB.stop(now + 0.035);
      } catch {
        // Ignore already-ended nodes
      }
      window.setTimeout(() => {
        try {
          oscA.disconnect();
          oscB.disconnect();
          filter.disconnect();
          env.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }, 60);
    },
  };

  activeHandles.add(handle);
  oscA.onended = () => {
    activeHandles.delete(handle);
    try {
      oscA.disconnect();
      oscB.disconnect();
      filter.disconnect();
      env.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  };

  oscA.start(opts.startTime);
  oscB.start(opts.startTime);
  oscA.stop(endTime + 0.03);
  oscB.stop(endTime + 0.03);
}

/**
 * Adds a deep cinematic bass impact / emergency rumble underneath the siren.
 */
function scheduleSubPulse(
  ctx: AudioContext,
  destination: AudioNode,
  startTime: number,
  duration: number,
  freqStart: number,
  freqEnd: number,
  gainPeak: number,
): void {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freqStart, startTime);
  osc.frequency.exponentialRampToValueAtTime(Math.max(28, freqEnd), startTime + duration);

  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(gainPeak, startTime + 0.025);
  env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(env);
  env.connect(destination);

  let stopped = false;
  const handle: ActiveSoundHandle = {
    stop: () => {
      if (stopped) return;
      stopped = true;
      try {
        osc.stop();
        osc.disconnect();
        env.disconnect();
      } catch {
        // Ignore already-ended nodes
      }
    },
  };
  activeHandles.add(handle);
  osc.onended = () => {
    activeHandles.delete(handle);
    try {
      osc.disconnect();
      env.disconnect();
    } catch {
      // Ignore cleanup errors
    }
  };

  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

/**
 * Plays a stage-calibrated military/sci-fi emergency siren segment synchronized
 * with the remaining countdown second (10 -> 1). Silently no-ops if audio is locked.
 */
export function playCountdownSirenStage(secondsRemaining: number, volumePct = 70): void {
  const ctx = audioCtx;
  if (!ctx || ctx.state !== "running") return;
  const dest = applyMasterVolume(volumePct);
  if (!dest || clampVolume(volumePct) <= 0) return;

  const now = ctx.currentTime;

  if (secondsRemaining <= 2) {
    // Critical Emergency (2-1s): twin intense lockdown siren bursts + deep bass slam
    scheduleSirenSweep(ctx, dest, {
      startTime: now,
      duration: 0.36,
      freqStart: 440,
      freqMid: secondsRemaining === 1 ? 800 : 740,
      freqEnd: 460,
      filterStart: 1200,
      filterPeak: 2200,
      filterEnd: 1100,
      gainPeak: 0.5,
      wave: "sawtooth",
      detuneCents: 9,
    });
    scheduleSirenSweep(ctx, dest, {
      startTime: now + 0.42,
      duration: 0.38,
      freqStart: 520,
      freqMid: secondsRemaining === 1 ? 860 : 790,
      freqEnd: 410,
      filterStart: 1300,
      filterPeak: 2350,
      filterEnd: 950,
      gainPeak: 0.52,
      wave: "sawtooth",
      detuneCents: 10,
    });
    scheduleSubPulse(ctx, dest, now, 0.38, 92, 42, 0.58);
    scheduleSubPulse(ctx, dest, now + 0.42, 0.4, 86, 38, 0.52);
  } else if (secondsRemaining <= 5) {
    // High Urgency (5-3s): faster alternating high-low warning horn + driving bass pulse
    scheduleSirenSweep(ctx, dest, {
      startTime: now,
      duration: 0.46,
      freqStart: 360,
      freqMid: 650,
      freqEnd: 410,
      filterStart: 980,
      filterPeak: 1850,
      filterEnd: 920,
      gainPeak: 0.42,
      wave: "sawtooth",
      detuneCents: 8,
    });
    scheduleSirenSweep(ctx, dest, {
      startTime: now + 0.46,
      duration: 0.4,
      freqStart: 560,
      freqMid: 410,
      freqEnd: 340,
      filterStart: 1500,
      filterPeak: 1220,
      filterEnd: 780,
      gainPeak: 0.34,
      wave: "sawtooth",
      detuneCents: 7,
    });
    scheduleSubPulse(ctx, dest, now, 0.52, 74, 42, 0.48);
  } else {
    // Initial Emergency Warning (10-6s): deep rising-and-falling facility siren
    const highPhase = secondsRemaining % 2 === 0;
    scheduleSirenSweep(ctx, dest, {
      startTime: now,
      duration: 0.88,
      freqStart: highPhase ? 290 : 455,
      freqMid: highPhase ? 495 : 310,
      freqEnd: highPhase ? 395 : 360,
      filterStart: 780,
      filterPeak: 1380,
      filterEnd: 820,
      gainPeak: 0.32,
      wave: "sawtooth",
      detuneCents: 6,
    });
    scheduleSubPulse(ctx, dest, now, 0.78, 62, 46, 0.36);
  }
}

/**
 * Plays one distinctive final emergency shutdown / lockdown tone when the session hits zero.
 */
export function playSessionClosedTone(volumePct = 70): void {
  stopAllAlertAudio();
  const ctx = audioCtx;
  if (!ctx || ctx.state !== "running") return;
  const dest = applyMasterVolume(volumePct);
  if (!dest || clampVolume(volumePct) <= 0) return;

  const now = ctx.currentTime;

  // Power-down horn sweep
  scheduleSirenSweep(ctx, dest, {
    startTime: now,
    duration: 1.15,
    freqStart: 420,
    freqMid: 230,
    freqEnd: 98,
    filterStart: 1450,
    filterPeak: 760,
    filterEnd: 220,
    gainPeak: 0.46,
    wave: "sawtooth",
    detuneCents: 8,
  });

  // Heavy command-center lockdown impact & resonant fifth decay
  scheduleSubPulse(ctx, dest, now, 1.35, 108, 34, 0.6);
  scheduleSubPulse(ctx, dest, now + 0.04, 1.1, 146.83, 146.83, 0.24);
  scheduleSubPulse(ctx, dest, now + 0.06, 1.0, 220, 220, 0.16);
}

/**
 * Plays a short real multi-stage emergency siren preview (Warning -> High -> Critical -> Shutdown)
 * so administrators can verify the actual sound and volume before saving.
 */
export async function previewEmergencySiren(
  volumePct = 70,
  onDone?: () => void,
): Promise<() => void> {
  stopAllAlertAudio();
  const unlocked = await unlockAlertAudio();
  if (!unlocked) {
    onDone?.();
    return () => undefined;
  }

  const myToken = sessionToken;
  previewActive = true;

  const steps: Array<{ delayMs: number; run: () => void }> = [
    { delayMs: 0, run: () => playCountdownSirenStage(8, volumePct) },
    { delayMs: 920, run: () => playCountdownSirenStage(7, volumePct) },
    { delayMs: 1840, run: () => playCountdownSirenStage(4, volumePct) },
    { delayMs: 2760, run: () => playCountdownSirenStage(2, volumePct) },
    { delayMs: 3620, run: () => playCountdownSirenStage(1, volumePct) },
    { delayMs: 4460, run: () => playSessionClosedTone(volumePct) },
    {
      delayMs: 5850,
      run: () => {
        if (sessionToken !== myToken) return;
        previewActive = false;
        onDone?.();
      },
    },
  ];

  for (const step of steps) {
    const id = window.setTimeout(() => {
      previewTimers.delete(id);
      if (sessionToken !== myToken) return;
      step.run();
    }, step.delayMs);
    previewTimers.add(id);
  }

  return () => {
    if (sessionToken === myToken) {
      stopAllAlertAudio();
      onDone?.();
    }
  };
}

export function disposeAlertAudio(): void {
  stopAllAlertAudio();
  if (audioCtx && audioCtx.state !== "closed") {
    void audioCtx.close().catch(() => undefined);
  }
  audioCtx = null;
  masterGain = null;
  compressor = null;
}
