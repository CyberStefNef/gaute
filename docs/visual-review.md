# Visual review gallery

Use the gallery to review appearance without manually recreating every app flow.
The catalogue is `validation/visual-review/scenarios.json`. IDs such as `TON-03`
are stable: comments should refer to that ID, its image hash and its capture
variant, rather than a changing grid position.

## Review a delivery

Open the self-contained `output/visual-review/index.html`, or run:

```bash
npm run review:serve
```

The review server prints a private review URL and binds to `127.0.0.1:8788`.
An HTTPS tunnel can make that URL accessible from a phone. The review page saves
comments and decisions directly to `var/visual-review/feedback.json`, outside the
app backend. The access path is retained in `var/visual-review/access.json`.
Both survive server restarts and gallery regeneration; neither is committed.
Never serve the checkout or `var/` as a static directory.

The page shows Saving, Saved, or a retry state. Pending edits stay in browser
storage until acknowledged. Concurrent edits require an explicit choice between
the saved comment and the local draft. Retrying a lost response does not create
a second revision. Comments apply to the exact screenshot; refreshed images do
not silently inherit approval. The server verifies the screenshot identity and
rejects unknown images, cross-origin writes and approval of missing captures.

Read submitted feedback without asking the user to copy it into chat:

```bash
npm run review:gallery -- feedback
```

The portable HTML remains available for offline review. Save gallery includes
its images and current notes and removes the hosted save endpoint. Offline notes
stay in that browser; Copy feedback and Export feedback remain fallback tools.
Hosted comments do not automatically notify or start an agent: read the feedback
when the user asks to apply it. There is no production connection or analytics.
A quick-tunnel URL can change after the tunnel restarts; the comments remain on
disk and can be reached through the replacement link.

- **Current source:** captured before/after the same application source fingerprint.
- **Source changed:** a newer source candidate exists; refresh before acceptance.
- **Historical reference:** prior evidence without a recorded source fingerprint.
- **Not captured:** the state is catalogued but lacks an image. This includes
  native permissions, live provider gates and private invitation/transfer screens.

These labels describe visual evidence, not functional or rollout acceptance.
The gallery never equates a state list with complete screenshot coverage.

## Refresh the gallery

```bash
npm run review:gallery -- list
npm run review:gallery
npm run review:serve -- --port 8788
```

Builds re-evaluate freshness and embed all PNGs into one portable HTML document.
They also write `index.json` without image bytes and `embed.html` with local image
paths for T3's `html_preview` / `html_render` tools. Those tools inline the local
images when publishing the review in the thread. The original plan is unchanged.

## Capture a real state

Start an isolated synthetic backend and the matching development bundle. Open
an owned T3 device using `device_list` then `device_open`; use the exact agent
launcher, serial, config and session returned. Prepare the state through actual
UI actions and owner-scoped APIs. Never reset or drive the user's physical phone.

```bash
npm run review:capture -- TON-03 --stay \
  --agent /absolute/path/to/agent-device \
  --serial emulator-5554 \
  --config /absolute/path/to/host-config.json \
  --session device-session-id \
  --platform android --locale en --theme dark \
  --fixture 'Synthetic review crew'
```

Without `--stay`, capture navigates to the scenario's normal route. Resource
routes and modal states must already be prepared. The collector requests full accessibility trees (including repeated unchanged states).
The capture command polls the
state's required/forbidden accessibility markers, checks again after the image,
and rejects changes to the source during capture. Markers should distinguish
roles and states, not merely find a common Back button. Review the image too:
markers do not prove layout quality. Use synthetic accounts only.

The initial automated adapter targets Android. iOS remains a separate device gate.
The state expectations currently use the app's English labels. English is the
initial automated capture language. For Norwegian, prepare matching expectations
before adding a variant; do not label English captures as Norwegian. Theme and
locale metadata describe the configuration the capture operator verified.

Raw snapshot text is not published. Private output paths, external symlinks,
changed image hashes and invitation/identity capability states fail closed.
Never publish a working QR code, invitation token, pairing code, cookie,
credentials, personal export, or storageState. Sensitive state slots remain
visible in coverage until an explicitly invalidated/sanitized fixture is available.
Historical reference images are an explicit allowlist and must be visually checked
before adding them. Removed Memories/recap screens are excluded.

## Keep coverage useful

For a visible UI change, refresh the affected IDs and shared navigation variants.
Include empty and populated states, important permissions/errors, a long-name
fixture and the relevant member/admin roles. Capture pending/loading states as
such; never present them as settled success. Add catalogue entries when adding a
screen or a meaningful new state. The registry test checks all current routes.

Required checks remain lint, formatting, typecheck and repository tests. The
library tests cover stale evidence, tampered images, script injection, source
changes, missing evidence and private-path exclusion. Browser QA should exercise
search, filters, opening/closing, notes, persistence, feedback exports, downloads,
keyboard navigation, mobile width and image decoding.
