export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function getExponentialBackoffDelay(
  attempt: number,
  baseMs: number,
  maxMs: number,
  jitterRatio = 0.2
): number {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  const jitter = raw * jitterRatio;
  const min = Math.max(0, raw - jitter);
  const max = raw + jitter;
  return Math.floor(min + Math.random() * (max - min));
}
