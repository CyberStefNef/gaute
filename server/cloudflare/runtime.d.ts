// The parts of the Workers runtime this server uses. Declared here instead of
// installing global Workers types, which would redefine fetch for the whole app.
interface R2ObjectMeta {
  size: number;
  httpEtag: string;
  uploaded: Date;
  range?: { offset?: number; length?: number; suffix?: number };
}
interface R2ObjectBody extends R2ObjectMeta {
  /** Missing when a condition in `onlyIf` did not hold. */
  body?: ReadableStream<Uint8Array>;
  text(): Promise<string>;
}
interface R2Bucket {
  head(key: string): Promise<R2ObjectMeta | null>;
  get(key: string, options?: { range?: Headers; onlyIf?: Headers }): Promise<R2ObjectBody | null>;
  put(key: string, value: string): Promise<unknown>;
}
interface Fetcher {
  fetch(request: Request): Promise<Response>;
}
interface GauteEnv {
  /** Maps, signed updates, catalogues and Play release metadata. */
  FILES: R2Bucket;
  /** Private copies of shared data; a lifecycle rule deletes them after 30 days. */
  BACKUPS: R2Bucket;
  ASSETS: Fetcher;
  CATALOGUE: { getByName(name: string): Fetcher & { backup(): Promise<void> } };
  CONVEX_URL: string;
  CONVEX_SITE_URL: string;
  /** Lets the backend trust the visitor address this Worker reports. */
  GAUTE_PROXY_SECRET: string;
  /** Deploy key used only to update the venue index after a publication. */
  CONVEX_DEPLOY_KEY: string;
}
declare module 'cloudflare:workers' {
  export const env: GauteEnv;
  export class DurableObject {
    constructor(ctx: DurableObjectState, env: GauteEnv);
    protected ctx: DurableObjectState;
    protected env: GauteEnv;
  }
  interface DurableObjectState {
    storage: {
      sql: {
        exec(
          sql: string,
          ...values: (string | number | null)[]
        ): { toArray(): Record<string, unknown>[] };
      };
      transactionSync<T>(action: () => T): T;
    };
  }
}
