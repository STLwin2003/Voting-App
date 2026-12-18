import { afterEach, describe, expect, it, vi } from "vitest";
import { startSessionExpiryScheduler } from "./sessions.scheduler.js";

afterEach(() => vi.useRealTimers());

describe("session expiry scheduler", () => {
  it("runs one sweep at a time and stops cleanly", async () => {
    vi.useFakeTimers();
    let finishSweep: (() => void) | undefined;
    const sweep = vi.fn(() => new Promise<void>((resolve) => { finishSweep = resolve; }));
    const stop = startSessionExpiryScheduler(sweep);

    await vi.advanceTimersByTimeAsync(5_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sweep).toHaveBeenCalledTimes(1);

    finishSweep?.();
    await stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sweep).toHaveBeenCalledTimes(1);
  });
});
