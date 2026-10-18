# Who pays the next round

Shared groups can start a round-payment order once at least two members have joined. The server shuffles all current members once and persists that order. Each Paid round action increments the suggested person's count and advances to the next person. After one complete rotation, the same order repeats indefinitely. New members append to the end; they never reshuffle existing turns. These counts are separate from personal beer counters.

The compact Tonight card shows the next payer. Expand Rounds paid for the fixed order, each member's count, and Undo last round. Undo decrements the last person's count and restores their turn. All joining members can record/undo; view-only invitations can read the state. Rounds are group-wide across bars and are retained with that group.

Recording requires a connection. Cached order/counts remain visible offline. The server checks membership, request identity and the expected round version, so double taps/retries and simultaneous payments do not advance two turns. Undo advances the version too, preventing old requests from becoming valid again. An interrupted request may have reached the server: the client refreshes the snapshot after an error before offering the next action.

State is an optional field in existing group metadata, so existing groups need no database schema migration. The new endpoint is POST /api/payment-rounds, shared by the Node service and the historical Worker adapter. Native release and backend deployment must accompany one another. Pure rotation tests, concurrent/authenticated backend tests and browser checks cover the first shuffle, repeated cycles, undo and new members.
