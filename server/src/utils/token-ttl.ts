export function ttlToMilliseconds(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl);
  const amount = Number(match?.[1]);
  const unit = match?.[2];
  const multiplier =
    unit === "s"
      ? 1_000
      : unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : unit === "d"
            ? 86_400_000
            : 0;
  if (!Number.isSafeInteger(amount) || amount < 1 || multiplier === 0) {
    throw new Error("Invalid token lifetime configuration");
  }
  const milliseconds = amount * multiplier;
  if (!Number.isSafeInteger(milliseconds)) {
    throw new Error("Invalid token lifetime configuration");
  }
  return milliseconds;
}
