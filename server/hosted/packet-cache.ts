/**
 * Encoded catalogue packets, least recently used first out, bounded so
 * arbitrary city combinations cannot grow memory without limit. Bodies are kept
 * as UTF-8 bytes: their size is exact (a JavaScript string of non-Latin-1 text
 * can take twice its length in memory) and they live outside the JS heap.
 */
export class PacketCache {
  private packets = new Map<string, Uint8Array>();
  /** Bytes held: bodies plus their keys (two bytes per key character). */
  bytes = 0;
  private encoder = new TextEncoder();
  constructor(
    private readonly maxBytes = 96 * 1024 * 1024,
    private readonly maxEntries = 256,
  ) {}
  get size() {
    return this.packets.size;
  }
  get(key: string, build: () => string): Uint8Array {
    const hit = this.packets.get(key);
    if (hit !== undefined) {
      // Most recently used last; the entry and its size are unchanged.
      this.packets.delete(key);
      this.packets.set(key, hit);
      return hit;
    }
    const body = this.encoder.encode(build());
    if (this.cost(key, body) > this.maxBytes) return body;
    this.packets.set(key, body);
    this.bytes += this.cost(key, body);
    for (const [oldest, value] of this.packets) {
      if (this.bytes <= this.maxBytes && this.packets.size <= this.maxEntries) break;
      this.packets.delete(oldest);
      this.bytes -= this.cost(oldest, value);
    }
    return body;
  }
  private cost(key: string, body: Uint8Array) {
    return body.byteLength + key.length * 2;
  }
}
