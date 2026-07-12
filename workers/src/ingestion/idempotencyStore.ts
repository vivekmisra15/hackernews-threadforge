export interface IdempotencyStore {
  has(key: string): Promise<boolean>;
  set(key: string, ttlSeconds: number): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly values = new Map<string, number>();

  async has(key: string): Promise<boolean> {
    const now = Date.now();
    const expiresAt = this.values.get(key);
    if (!expiresAt) {
      return false;
    }
    if (expiresAt <= now) {
      this.values.delete(key);
      return false;
    }
    return true;
  }

  async set(key: string, ttlSeconds: number): Promise<void> {
    this.values.set(key, Date.now() + ttlSeconds * 1000);
  }
}
