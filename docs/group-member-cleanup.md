# One-off group member cleanup — 17 October 2026

Correction: the user clarified that the former Host identity is **Max**. Treating it as an unnamed placeholder was incorrect. Max’s existing identity was restored to the payer queue, which now repeats **Stefan → Gaute → Jørgen → Max**, with Stefan next. Access and totals are preserved. The backend now appends a returning named identity to round order as well as membership; a regression test covers this case. The paragraphs below record the original maintenance operation.

The user requested a one-off cleanup of current queues, keeping the latest registration for repeated names. Registration order is the stored members array order. Matching ignores case, surrounding/repeated spaces and Unicode normalization. This is maintenance only: normal joining and renaming do not invoke name-based merging.

The cleanup changed two groups and removed six redundant visible registrations, including the unnamed legacy Host placeholder. The live round queue now has three named payers, each once, while preserving the next payer and fixed order. Beer and round totals are preserved; counters are combined under the retained identity. The old placeholder creator is held privately as an unnamed inactive identity and can enter their real name later.

Authenticated aliases retain earlier member credentials and translate old pending beer-count edits to the retained identity. Snapshots return the authenticated current member ID so updated clients can refresh their saved identity. Aliases and inactive credentials are never exposed in public snapshots. Existing creator permissions remain intact. Host role labels are removed from the UI, and new group creation/joining asks for a name.

The maintenance command is `scripts/cleanup-group-members-once.ts`: without `--apply <backup-file>` it only reports a dry run. Apply takes a consistent SQLite backup, locks the database with a transaction and aborts if totals change. The production backup is `/var/lib/gaute/backups/member-cleanup-20261017T1815.sqlite`. A second dry run found no remaining cleanup. No timer or automatic cleanup policy was installed.

The backend and web release is `/opt/gaute/releases/member-cleanup-20261017T1815`. Signed Android updates are published for runtimes 2 and 3. See [deployment evidence](../evidence/group-member-cleanup.json). Any backend recovery must retain alias compatibility with the cleaned data; do not restore the database backup over newer group edits.
