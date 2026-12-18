import { expireDueSessions } from "./sessions.repository.js";

const SESSION_EXPIRY_INTERVAL_MS = 5_000;

export function startSessionExpiryScheduler(
  sweep: () => Promise<void> = expireDueSessions,
): () => Promise<void> {
  let inFlight: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (inFlight) return;
    const task = sweep()
      .catch(() => {
        console.error("Session expiry sweep failed");
      })
      .finally(() => {
        if (inFlight === task) inFlight = undefined;
      });
    inFlight = task;
  }, SESSION_EXPIRY_INTERVAL_MS);
  timer.unref();

  return async () => {
    clearInterval(timer);
    await inFlight;
  };
}
