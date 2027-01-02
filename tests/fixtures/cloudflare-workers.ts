/** Stands in for `cloudflare:workers`, which exists only inside Workers. */
export const env = (globalThis as unknown as { gauteWorkerEnv: GauteEnv }).gauteWorkerEnv;
export class DurableObject {
  constructor(
    protected ctx: unknown,
    protected env: GauteEnv,
  ) {}
}
