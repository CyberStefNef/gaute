import handler from "vinext/server/fetch-handler";
import { runWithConnectorBinding } from "../lib/connector-context";
import type { ConnectorBinding } from "../lib/connector-contract.mjs";
import { downloadApk } from "../lib/apk-download";
export { QueueLive } from "../lib/queue-live";

export default {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext<{ CONNECTORS?: ConnectorBinding }>) {
    const path = new URL(request.url).pathname;
    if (["/api/live", "/api/queue", "/api/members", "/api/ratings", "/api/routes"].includes(path) && env.QUEUE_LIVE) {
      return env.QUEUE_LIVE.get(env.QUEUE_LIVE.idFromName("queues-v1")).fetch(request);
    }
    if (["/apk", "/android.apk"].includes(new URL(request.url).pathname)) {
      return downloadApk(request, env.ASSETS);
    }
    if (env.ASSETS && (['/', '/join', '/route', '/queue-map', '/about', '/directory'].includes(path) || /^\/venue\/[^/]+\/?$/.test(path))) {
      return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
    }
    let binding = ctx.props?.CONNECTORS;
    // Local preview emulates the same request-scoped capability. This branch and
    // the auxiliary service binding are absent from production builds.
    if (import.meta.env.DEV && !binding && env.CONNECTORS) {
      const preview = env.CONNECTORS;
      const expiresAt = Date.now() + 60_000;
      binding = {
        async getContext() {
          if (Date.now() >= expiresAt) return { status: "request_context_expired" };
          return preview.getContext?.() ?? { status: "binding_unavailable" };
        },
        async invoke(connectorId, actionName, args) {
          if (Date.now() >= expiresAt) {
            return { status: "request_context_expired", message: "This request has expired. Please try again." };
          }
          return preview.invoke(connectorId, actionName, args);
        },
      };
    }
    return runWithConnectorBinding(binding, () => handler.fetch(request, env, ctx));
  },
};
