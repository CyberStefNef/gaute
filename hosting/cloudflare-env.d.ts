declare namespace Cloudflare {
  interface Env {
    ASSETS?: Fetcher;
    QUEUE_LIVE?: DurableObjectNamespace;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
