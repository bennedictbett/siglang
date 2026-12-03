/**
 * Downloads signer clips ahead of time and hands the player a blob URL, so starting a clip (and
 * seeking to its trim point) never waits on the network. A failed or over-budget download resolves
 * to the original URL, so the player still tries streaming it normally.
 */

const DEFAULT_MAX_BYTES = 200 << 20;
const DEFAULT_TIMEOUT_MS = 8000;

export interface ClipCacheOptions {
  fetchFn?: (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;
  makeUrl?: (blob: Blob) => string;
  maxBytes?: number;
  timeoutMs?: number;
}

export class ClipCache {
  private readonly entries = new Map<string, Promise<string>>();
  private readonly fetchFn: NonNullable<ClipCacheOptions["fetchFn"]>;
  private readonly makeUrl: NonNullable<ClipCacheOptions["makeUrl"]>;
  private readonly maxBytes: number;
  private readonly timeoutMs: number;
  private bytes = 0;

  constructor(opts: ClipCacheOptions = {}) {
    this.fetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init));
    this.makeUrl = opts.makeUrl ?? ((blob) => URL.createObjectURL(blob));
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** A URL the <video> can load right now: the downloaded blob, or `url` itself if it can't be cached. */
  get(url: string): Promise<string> {
    let entry = this.entries.get(url);
    if (!entry) {
      entry = this.download(url);
      this.entries.set(url, entry);
    }
    return entry;
  }

  /** Downloads `urls` in the background, `concurrency` at a time. Resolves when all are settled. */
  async warm(urls: Iterable<string>, concurrency = 3): Promise<void> {
    const queue = [...new Set(urls)].filter((u) => !this.entries.has(u));
    const worker = async () => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) await this.get(url);
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  }

  private async download(url: string): Promise<string> {
    if (this.bytes >= this.maxBytes) return this.forget(url);
    try {
      const resp = await this.fetchFn(url, { signal: AbortSignal.timeout(this.timeoutMs) });
      if (!resp.ok) return this.forget(url);
      const blob = await resp.blob();
      if (this.bytes + blob.size > this.maxBytes) return this.forget(url);
      this.bytes += blob.size;
      return this.makeUrl(blob);
    } catch {
      return this.forget(url);
    }
  }

  /** Drops the entry so a later request can retry, and falls back to streaming the original. */
  private forget(url: string): string {
    queueMicrotask(() => this.entries.delete(url));
    return url;
  }
}
