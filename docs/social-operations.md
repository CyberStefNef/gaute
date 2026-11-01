# Social operations and retention

This is a source/runbook change only. It grants no permission to push, deploy,
release, contact pilot groups or send notifications. Follow `AGENTS.md` and the
release process in `deployment.md`. All rehearsals use synthetic local data.

## Retention policy

- Personal visits, favourites, private plans and text memories remain until their
  owner removes them or deletes the profile. They are never made public by age,
  recovery, a merge or a feature flag. Group bookkeeping retains its original
  authors and consistency while personal attendance is removed.
- An unlinked profile is considered abandoned only after **365 days** without
  authenticated activity, after the published policy start, and when all its
  known owners have no linked provider account and no live session. Missing or
  excessive ownership state is an operator review item, never permission to
  erase someone else's profile. The bounded daily `retention:sweep` requests the
  same durable deletion used by the owner. Existing profiles get a full year
  from `GAUTE_RETENTION_POLICY_START`; the worker stays off until this notice is
  published and the environment gate is explicitly enabled.
- A live session or linked provider account protects a profile from abandoned
  guest cleanup. `people:ensure` and the authenticated heartbeat record activity.
  The heartbeat has no location or analytics payload. Optional provider recovery
  is separate from calendar permission. Names and email strings prove no rights.
- Resolved person and group moderation evidence expires after **90 days**.
  Unresolved person/group evidence is erased after **365 days**, while its minimal open
  review receipt remains. Reports capture only currently authorized text and
  scrub links/credentials. An author's later withdrawal does not delete narrowly
  retained moderation evidence. This retention must be disclosed before pilot
  admission. Shared bookkeeping is not a retained personal venue trail.
- The minimal privacy audit ledger retains **90 days**; expired original-member
  event invitations are removed after **30 days**. Minimal ownership/deletion
  tombstones and operation receipts remain while those identifiers can still be
  replayed. They contain no profile name, visit text or reusable session secret.
- Provider withdrawal reconciliation retains a **seven-day** late-write cleanup
  horizon. Cleanup that cannot finish remains visibly blocked, with private
  access already revoked. Operators must resolve it; deleting ciphertext is not
  proof of provider removal. Disconnect explicitly keeps delivered entries,
  stops writes and revokes the grant. Identity deletion removes managed entries
  before revocation. Copies already downloaded by others cannot be recalled.
- Current host backup ageing is **14 days**. Administrative checkpoint files,
  temporary import files and off-host copies use the same maximum ageing, with
  encryption and a separate protected key ring. Erasing active data is immediate
  authorization withdrawal, not a claim that an old backup vanished instantly.

## Fenced recovery

`npm run privacy:checkpoint -- <command> <named options>` is administrative
recovery, **never a guest backup/import**. It accepts a protected self-hosted env
file; remote targets additionally require `--allow-remote`. Do not run a remote
operation merely because this runbook describes it.

The current complete checkpoint contains every application table plus the pinned
Better Auth component tables. The maintenance table is independent. The schema
coverage test must fail when a new table lacks recovery coverage. Pages are read
at one consistent database timestamp. AES-256-GCM authenticates the instance,
key ID and format; the key is separate from auth, private sync and calendar keys.
Keep those original service key rings separately available too. Never log their
values or put checkpoint contents into a support ticket.

1. Take ingress and provider work out of service; set **external**
   `GAUTE_RESTORE_MODE=1` before any historical import. Preserve this environment
   fence outside the imported database. Wait for in-flight provider requests to
   settle and retain their existing idempotent reconciliation receipts.
2. On the current authoritative state, run `export --env-file <protected-env>
   --key-file <separate-ring> --instance <instance-id> --out <encrypted-file>`.
   The command establishes a transactional database fence and captures current
   ownership **and private history together**. A partial merge ledger cannot
   safely reconstruct operation namespaces or newer encrypted drafts.
3. Record the returned maintenance start and the independently known historical
   backup time. `verify --checkpoint <file> --key-file <ring> --instance <id>
   --maintenance-started-at <ISO> --backup-created-at <ISO>` rejects tampering,
   cross-instance material, missing coverage, pre-fence checkpoints and backups
   older than 14 days. Do not invent a timestamp to admit incomplete recovery.
4. If historical recovery is needed, use the pinned **official Convex import**
   with the original snapshot. Do not rewrite its ZIP, normalize IDs, restore
   users by display name, or serve the historical tables. The external fence
   keeps even a restored old maintenance row from reopening access.
5. `restore-security` with the verification options, `--env-file` and a private
   `--work-dir` replaces **all** checkpointed root/component tables with current
   authenticated data. Despite its historical command name this includes private
   visits, group bookkeeping, merged operation IDs, source-session revocation,
   deletion, consents, inbox and jobs. Current complete state supersedes old
   application tables; old consent/identity state is never combined with newer
   history. Import failures leave maintenance closed. Temporary plaintext files
   are mode 0600 and removed after each table.
6. `admit` with the same options compares every restored table, ID, nested field
   and receipt against the encrypted current checkpoint before clearing the DB
   fence. It **does not clear the external fence**. Check service key rings,
   blocked cleanup/merge jobs, private history, health metrics, privacy gates,
   legacy-client projections and provider reconciliation before explicitly
   returning ingress and clearing `GAUTE_RESTORE_MODE`.

If the authoritative current checkpoint, service keys or required ownership
state is unavailable after a disaster, recovery **stays quarantined**. A daily
old snapshot alone is not sufficient evidence that post-backup deletions or
withdrawals are preserved. Off-host recovery coverage and its acknowledged
recovery-point objective are deployment prerequisites, not supplied by a local
rehearsal. This implementation intentionally refuses an unverifiable restore.

`npm run test:social-auth -- --restore` owns a fresh pinned local container,
exports an older official snapshot, then merges/deletes/restricts real guests.
It imports the old snapshot, proves premature admission fails, restores current
encrypted state, and checks exact private history, revoked/deleted users and an
unrelated surviving guest. It never targets an existing production backend.

## Limits and monitoring

`socialOperations:health` is an internal, bounded query returning only capped
counts, ages and alert booleans. It exposes no owner IDs, tokens, report bodies,
capabilities or venue trails. Attach it to the deployment's protected monitoring
before admission; no external monitoring service was created by this work.

| Signal                          | Initial operator threshold                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Open person reports             | >100 or oldest >48 hours                                                                                      |
| Push work overdue by one minute | >100                                                                                                          |
| Blocked calendar entries        | >10                                                                                                           |
| Blocked deletion or merge       | Any                                                                                                           |
| Community build collecting      | >15 minutes                                                                                                   |
| Uncertain abandoned ownership   | Any review finding                                                                                            |
| Consumer private sync/outbox    | >5 minutes online; preserve drafts, investigate before retrying publication                                   |
| Interactive API / web response  | p95 >3 seconds for five minutes in the pilot environment                                                      |
| Background mobile use           | Compare an idle 30-minute baseline and social-enabled run on actual devices; no location polling is permitted |

Server bounds include 20 friend invites/day, 20 events/day, 20 recaps/day,
49 event invitees, 200 friends, 30 status changes/hour, 500 cached device visits,
500 personal plan stops, 500 favourite places, 20 notification devices, bounded
map/history/export pages and idempotent retry receipts. Anonymous auth creation
is durably limited to 20/minute per reported IP; normal auth routes use 120/minute.
The public signing-key endpoint is excluded so validation load cannot deny valid
sessions. Verify the deployed proxy's trusted client-IP handling; do not trust a
client-supplied forwarded header or use this throttle as proof against profile
farming. Community labels count profiles, not verified unique humans.

Synthetic integration timings are local regression evidence, not battery/network
or production latency measurements. Record real supported-device/network samples
and establish the baseline before admitting pilot groups.

## Incidents, support and release admission

The pilot needs an acknowledged **named moderation/support owner**, monitored
contact/rota and response coverage. No person was silently assigned that duty.
The maintainer must acknowledge this operational assignment before admission.
Use the authenticated My data request route for ownership-sensitive support.
A lost unlinked session has no name-based recovery, deletion or disclosure path.
A support ticket never authorizes impersonation or credentials in chat.

Rehearse with synthetic records: report and narrowly capture permitted evidence,
triage/resolution/suspension, source session loss without matching by name,
sharing pause with legacy group capabilities, and fenced old-backup recovery.
Record who reviewed each result and the support contact. Blocked provider cleanup
requires review of only the managed destination and original account permission;
do not broaden scopes or search unrelated calendars to hide an uncertain result.

Emergency sequence: set `GAUTE_SHARING_ENABLED=0`,
`GAUTE_COMMUNITY_PUBLISH_ENABLED=0`, `GAUTE_SOCIAL_PUSH_ENABLED=0` and
`GAUTE_CALENDAR_SYNC_ENABLED=0`. Keep authenticated private data and restrictive
controls available. Explicit provider cleanup remains permitted outside restore
maintenance. Verify old capability clients also receive redacted projections.
Never roll back the backend to code without ownership/privacy enforcement.
Re-enable only after the incident is resolved; old hidden activity is not backfilled.

The all-time publication gate stays off until sparse/repeated-release,
differencing and anonymous-profile farming assessments pass on real eligible
participation. Synthetic five-profile fixtures prove computation/UI only. Apple
Calendar stays disabled pending approved access and its own provider/device
proof. Public pilot invitations, store disclosures, production routing/provider
configuration, physical device/battery testing and release are separate gates.
