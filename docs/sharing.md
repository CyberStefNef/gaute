# Shared queues

The working service is public HTTPS at `https://stef-laptop.tail2c84a9.ts.net:10000`. It uses free Tailscale Funnel in front of SQLite on Stef’s laptop. Friends need neither Tailscale nor an account. **This is not managed cloud storage: the laptop must stay on and connected.** The app says this before creating a shared queue.

The existing private catalogue/update service on HTTPS8443 and the other private HTTPS443 service remain tailnet-only. Only the separate queue service on localhost4784 is exposed through public HTTPS10000.

## Use and persistence

Create a queue from Tonight, then share the invite. Friends can open the same link in their browser, add beers, edit notes, reorder, remove and tick them off; the browser also offers an app link. The installation identity, last snapshot and pending edits persist in SQLite on Android and localStorage in a browser. A personal queue is backed up before joining and restored when leaving. Leaving or switching queues is blocked while edits remain unsynced.

Changes are separate idempotent operations, not replacement queue uploads. Different item fields merge independently. Concurrent changes to the same field use the server’s application order. Deletes retain tombstones, so an old offline note or retried add cannot resurrect a removed beer. Offline changes remain queued and are retried on reconnect, app activation and an eight-second foreground polling interval.

A queue has a maximum of300 total item IDs including tombstones; start a new queue for another evening. Notes are limited to2000 characters. Requests are limited to64KiB,100 operations; clients send10 operations per request. The server currently allows12 new queues per IP/hour.

## Capability security

An invite contains a randomly generated256-bit capability in its URL fragment. Fragments are not sent in normal HTTP requests or referrer headers. The client sends it in an Authorization bearer header. Server storage keeps only the SHA-256 capability hash; there is no queue-list endpoint and no capability in server logs. A no-referrer policy, no third-party scripts and restrictive browser-page CSP reduce link leakage. Anyone holding the invite can read and edit; there is no per-person removal or ownership role. Keep invitations inside the intended group.

The public catalogue endpoint returns the same current cheapest eligible offer used by the app, with actual serving size and meaningful conditions. Public queue data does not expose the private catalogue/update server or evidence directory. SQLite queue data resides in `data/shared-queues.sqlite` and its WAL; preserve this separately from `data/pils.sqlite`.

## Service maintenance

```bash
bash scripts/start-queue-service.sh
systemctl --user status gautesbeercorner-queue.service
curl --fail https://stef-laptop.tail2c84a9.ts.net:10000/health
```

To stop public sharing without affecting private services:

```bash
tailscale funnel --https=10000 off
systemctl --user stop gautesbeercorner-queue.service
```

The service is enabled under user systemd and restarts after failures. Its working directory is this repository. No paid infrastructure or new native dependencies were added.

## Free managed-hosting research

Checked2026-10-16 against [Convex’s pricing](https://www.convex.dev/pricing), [limits](https://docs.convex.dev/production/state/limits), [HTTP actions](https://docs.convex.dev/functions/http-actions), and its [anonymous development explanation](https://stack.convex.dev/anonymous-development). Convex has a Free plan, but anonymous CLI development runs locally; a cloud deployment needs an account. No Convex deployment key or saved CLI account was present. The existing saved browser profile redirected to sign-in; browser automation could not complete authentication. Existing Cloudflare Tunnel certificates are not Workers/D1 deployment credentials; no Wrangler OAuth/API token was found. These limitations are why this release uses the explicit laptop-hosted fallback.

`src/lib/shared-queue.ts` uses ordinary JSON REST and an endpoint stored with each session, so a future managed backend can keep the same client protocol. Do not label the present fallback as cloud storage or activate a paid plan. Free-plan resources must be checked at actual deployment.

## Verification

`npm test` covers capability separation, independent-field merges, operation deduplication, tombstones, validation and atomic rejection. `node scripts/test-public-queue.cjs` exercises public HTTPS with two isolated Chromium browser contexts, concurrent note/done edits, focus across polling and offline recovery. Its test item is removed afterward; no real shared queue is modified.
