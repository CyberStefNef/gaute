# Evening summaries, records, popular routes and open evenings

**Status: accepted by the owner and implemented (22 November 2026).** The owner
asked for the full implementation and accepted the proposed decisions D2–D12;
the collaborators have not reviewed it. The owner's answers to the open
questions, and where the implementation differs from this proposal, are
recorded in [scope changes](strava-for-beer-scope.md).

## Goal

The aim is to make a night out feel like a Strava activity. Friends can see one
another's evening, finished or still under way, with a few honest stats. People
can start from routes that others enjoyed and celebrate exploring new places.
Anyone in the city can join an evening that its host has left open.

The request has five parts:

1. Show friends' bar-to-bar evenings in Activity with their stats. "Open" means
   in progress and "closed" means finished.
2. Offer popular routes to choose from as the number of users grows.
3. Award achievements such as "5 different bars tonight, new record".
4. Let other people join an open evening tonight.
5. Let people share achievements outside the app.

## What already exists

Most of the foundation shipped with the social release on 6 November 2026.

| Need                                  | Existing code                                                                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Friends, blocks and mutes             | `friendships`, `personBlocks` and `personMutes` in `convex/socialSchema.ts` and `convex/personSchema.ts`                                       |
| Timestamped check-ins                 | `visits` (`occurredAt`, `endedAt`, `night`, `audience`), plus `checkIn`, `finishVisit` and `correctVisit` in `convex/social.ts`                |
| Per-venue history                     | `personalPlaces`, which records the first and last visit and a visit count                                                                     |
| Group evenings and stops              | `groups` (`eveningExpiresAt`), `members` and `items` in `convex/schema.ts`; `convex/groupPrivacy.ts`; `closeOpenEvening` in `convex/groups.ts` |
| Activity feed                         | `src/components/activity-feed.tsx` and `src/lib/social-activity.ts`, which show shared visits and shared routes                                |
| Inbox and push                        | `socialInbox`, `convex/socialPushDelivery.ts` and `src/app/social-inbox.tsx`                                                                   |
| Privacy                               | `audience` (private, friends or group), Ghost mode, withdrawal, export and deletion in `convex/sharingPolicy.ts` and `convex/socialPolicy.ts`  |
| Aggregation with a small-numbers rule | The community heatmap in `convex/communitySchema.ts`, which publishes a venue only once five contributors have visited it                      |
| Routes                                | Saved and shared group routes (`routes`), and the route planner in `src/lib/routes.ts` and `src/app/route.tsx`                                 |
| External share                        | `shareLink()` in `src/lib/link-actions.ts` (native share sheet and Web Share)                                                                  |
| Public pages                          | The Hono server in `server/hosted/` already serves generated venue pages with Open Graph tags (see [web metadata](web-metadata.md))            |

Four things are missing:

- Per-evening summaries.
- Achievements and records. Nothing like them exists today.
- Popular routes built from many people's evenings.
- A way to join an evening without an invitation. Today a person can join only
  with an invite token or a friend's in-app invitation.

## Decisions to review

_User_ marks a decision the project owner made on 15 November 2026. _Proposed_
marks a decision that came out of the research and needs the reviewers' opinion.
Line numbers refer to [the original plan](strava-for-beer-plan.md).

| #   | Decision                                                                                                                                                                                                                                                                                                      | Source   | Relation to earlier decisions                                                                                                       | Rationale                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| D1  | Anyone in the city can ask to join an open evening, and the host approves each request. The choices are _Only invited_, _Friends_ and _Anyone nearby_. _Only invited_ is the default.                                                                                                                         | User     | **Overrides** line 77, which excludes "public individual presence"                                                                  | Helping people meet in person is the purpose of the product             |
| D2  | Before approval, a stranger sees the evening name, the area, the next stop and how many are going. Names and all stops appear only after approval. Nobody's live location is ever shown.                                                                                                                      | Proposed | Narrows D1 so that most of the privacy aim behind line 77 still holds                                                               | Reduces the risk of stalking and unwanted visits                        |
| D3  | Public evenings ship with safety tools: <br>• a report action that reuses `contentReports`<br>• a cap on join requests<br>• the host can remove and block people<br>• a member cap<br>• a hosting requirement (a minimum account age or a linked account)<br>• `GAUTE_SHARING_PAUSED=1` also pauses discovery | Proposed | New                                                                                                                                 | D1 brings strangers together                                            |
| D4  | Achievements are about exploration only: bars, areas, new places and milestones. They never count drinks or money. There are no leaderboards, and no push notifications about records.                                                                                                                        | User     | **Follows** line 305 ("avoid consumption leaderboards, quantity challenges, or drinking streaks")                                   | Alcohol policy, app store rules and wellbeing                           |
| D5  | Achievements are private by default. Each record is shared only by choice.                                                                                                                                                                                                                                    | Proposed | Follows the rule that check-ins never share anything automatically                                                                  | Consistent with the existing privacy model                              |
| D6  | Achievements can be shared outside the app as a link card. This uses the share sheet, a revocable `gaute.beer/r/<token>` page and static Open Graph images. It needs no new dependency and ships as an over-the-air update.                                                                                   | User     | A new public surface                                                                                                                | Growth without the cost of a native release                             |
| D7  | The public record page never shows venue names while the evening is live. Venue names are hidden by default and can be shown only after the evening ends. The page is `noindex` and can be revoked. The share sheet says "Anyone with the link can see this."                                                 | Proposed | Ghost mode and blocks cannot reach a public link                                                                                    | A shared link must not reveal where someone is right now                |
| D8  | An Instagram Stories image is postponed. It would need `react-native-view-shot` and `expo-sharing`.                                                                                                                                                                                                           | User     | The dependency rule in `AGENTS.md`                                                                                                  | It needs approval for the dependencies and a Play AAB release           |
| D9  | Popular routes reuse the heatmap rule: a route is published only once five distinct contributors have shared it. Only shared activity that was not ghosted counts.                                                                                                                                            | Proposed | Reuses the heatmap policy and **inherits its accepted risk**: one person can make several anonymous profiles to reach the threshold | The same privacy guarantees and the same aggregation pattern            |
| D10 | A shared evening summary shows bars, time, area and the order of stops. It never shows drink counts.                                                                                                                                                                                                          | Proposed | Follows D4                                                                                                                          | Consistent with D4                                                      |
| D11 | There is no new tab. <br>• Summaries go in Activity.<br>• _Open tonight_ goes in Community → Events.<br>• Popular routes go in Community → Routes.<br>• Join requests go in the Inbox.<br>• Records go in Account → My places.                                                                                | Proposed | Follows [navigation](navigation.md)                                                                                                 | Keeps the five tabs and the existing vocabulary ("Evening", not "Plan") |
| D12 | The stop strip is the only new visual element. Gold is used only for achievements. Everything else uses the existing components in `src/components/ui/`.                                                                                                                                                      | Proposed | Follows the [implementation conventions](implementation-conventions.md)                                                             | Gives Gaute its own look rather than Strava's                           |

### Open questions

1. Is host approval enough for D1, or should public hosting start as an opt-in
   beta?
2. What minimum account age should be required to host a public evening (D3)?
3. Should discovery use the device's location, or a city chosen in Settings?
4. Is the profile-farming risk acceptable for popular routes (D9), or must
   anti-farming protection come first?
5. Is a member cap of 12 people right for public evenings?

## Phases and estimate

These are rough figures for focused implementation, including tests and visual
review. Each phase can ship on its own as an over-the-air update, and none needs
native changes.

| Phase | Scope                                                                   | Estimate      |
| ----- | ----------------------------------------------------------------------- | ------------- |
| 1     | Evening summaries in Activity                                           | 2–3 days      |
| 2     | Achievements, records and the public share link                         | 5–6 days      |
| 3     | Popular routes                                                          | 3–4 days      |
| 4a    | Open evenings for friends (join with one tap)                           | About 3 days  |
| 4b    | Public open evenings: discovery, host approval and safety tools         | 1.5–2.5 weeks |
| —     | The shared stop strip, review states and copy, spread across all phases | 2–3 days      |

The total is about four to five weeks. Phases 1 to 4a fit the current privacy
model and take about two and a half weeks. Phase 4b carries most of the risk
and depends on D1–D3.

### Phase 1: evening summaries

When a group evening ends (`closeOpenEvening` or the morning expiry), or when a
personal night of visits finishes, the server derives a summary:

- the bars visited, in order
- the areas covered
- the duration
- the walking distance between stops

The summary is built only from visits the viewer is allowed to see. Private and
ghosted visits are left out, and a withdrawal recomputes the summary. An evening
still in progress appears as live, and a finished one as closed.

### Phase 2: achievements, records and sharing

A new `achievements` table is calculated from `visits` and `personalPlaces`
whenever a visit is finished or corrected. It covers:

- the most distinct bars in one night (a personal record)
- the first visit to a venue or an area
- milestones for distinct places visited

Corrections and deletions recalculate the results. Achievements are included in
export and deletion.

Sharing a record creates an `achievementShares` row with a random token. The
Hono server renders `https://gaute.beer/r/<token>` from an internal Convex query
that returns only public fields:

- the first name
- the record text
- the date
- the area
- the number of bars

The page carries Open Graph and Twitter tags so that chats show a preview
without running scripts. It is `noindex`, and `/r/` is disallowed in
`robots.txt`. Each achievement type (record, new place, new area, milestone)
has a fixed 1200 × 630 preview image, made the same way as the existing card in
`public/brand/`, so no image-generation library is needed. Revoking a link, or
deleting the account, replaces the page with "This record is no longer shared."
The page also offers "Open in Gaute" and a link to get the app.

### Phase 3: popular routes

The server collects ordered sequences of two to four stops from shared, unghosted
evenings, and publishes a route once five distinct contributors have shared it.
Withdrawal and deletion remove a person's contributions, as they already do for
the heatmap. The list sits above saved routes in Community → Routes. Opening a
popular route opens the existing route sheet with _Start evening with these
stops_.

### Phase 4a: friends join open evenings

Phase 4a adds `visibility: closed | friends | public` to `groups`. Friends see
an open evening in Activity and join it through the existing
`prepareJoin`/`perform` flow, without an invite token.

### Phase 4b: public open evenings

The parts of phase 4b are:

- **Discovery.** _Open tonight_ lists public evenings in the city. Each entry
  shows only the area, the next stop and a coarse time.
- **Join requests.** Asking to join sends a request. The host sees it in the
  Inbox and as a push notification, then approves or declines.
- **After approval.** The new member sees names and all stops.
- **Ghost mode.** Ghost mode hides your own participation in public evenings.
- **Data handling.** Join requests are covered by deletion, export and merge.
- **Safety.** All of D3.

## User experience

### Visual direction

The design stays inside Gaute's existing system:

- the violet and gold tokens in `src/lib/theme.ts`
- feed rows with `PersonAvatar` and a bottom border
- the `Text` and `Button` variants

It does not copy Strava.

The one new element is the **stop strip**. It is a schematic line of the
evening's bars: dots joined by a line, a ring on the next stop and venue names
underneath. It takes the place of Strava's map thumbnail but needs no basemap
and shows no exact positions. A single component, `src/components/stop-strip.tsx`,
is used in feed rows, open-evening rows, popular routes and the route sheet.
Gold is kept for achievements, so a record stands out.

### Wireframes

A finished evening in Activity:

```text
(A) Ingrid                                   2 h
    Grünerløkka evening
    ●───●───●───●───●
    Tilt  Pigalle  Kontoret  Hasle  Ryes
    5 bars      3 h 40      Grünerløkka
    bars        time        area
    [★ New record: 5 different bars]     gold, only when a record was set
```

A live open evening in Activity or _Open tonight_:

```text
(M) Marius · out now                      12 min
    ●───●───◉┄┄○        next: Kontoret 22:30
    Anyone can join · 4 going
    [ Ask to join ]      after tapping, the same size: [ Requested ✓ ]
```

The _Who can join_ setting in Tonight:

```text
Who can join        Only invited ▾
                    Only invited / Friends / Anyone nearby
```

The first time someone chooses _Anyone nearby_, a sheet explains what strangers
see before and after approval.

### Interaction rules

- **Joining.** The flow is _Ask to join_, then _Requested_, which keeps the
  button the same width as the [visual audit](strava-visual-audit.md) requires.
  The host receives an Inbox item and a push. Once the host approves, Tonight
  opens the evening and a toast says "You joined Marius's evening". If the host
  declines, the requester sees only "Request not accepted".
- **Records.** When a check-in sets a record, one toast from the existing
  `sonner` says "New record: 5 different bars tonight" and offers a _Share_
  action.
  - There is no push notification about records.
  - Nothing prompts the person to visit one more bar.
- **Popular routes.** _Start evening with these stops_ asks whether to add the
  route's stops to an evening that already has stops, or to replace them.
- **Safety actions.** These use the existing dropdown menu:
  - _Report evening_ on public entries
  - _Remove from evening_ and _Block_ for the host in Group
- **Empty states point to an action.**
  - _Open tonight_: "No open evenings nearby right now", with _Start one_.
  - Popular routes: "Popular routes appear once enough people share their
    evenings."
  - Neither is shown while data is still loading.
- **Motion.** Motion answers the user's own actions only: the _Requested_
  change and toasts. There are no entrance animations.

### Quality floor

Every new screen must meet these requirements:

- 44-pixel touch targets
- light and dark themes from the tokens
- Norwegian text that wraps inside fixed-height stat columns
- an accessible label on the stop strip, such as "Route: Tilt, Pigalle,
  Kontoret; next stop Kontoret"
- reduced motion respected
- layouts at 390 pixels wide without horizontal scrolling; long routes collapse
  their middle stops (`●───●┄3 more┄●`)
- all copy through `t()`, with Norwegian Bokmål entries
- the same name for an action and its result throughout a flow

### Visual review states to add

These are scenario IDs for `validation/visual-review/scenarios.json`:

- `activity-evening-closed`
- `activity-evening-record`
- `activity-evening-live-open`
- `community-open-tonight`
- `community-open-tonight-empty`
- `community-popular-routes`
- `community-popular-routes-insufficient`
- `tonight-who-can-join`
- `tonight-public-explainer`
- `inbox-join-request`
- `tonight-join-requested`
- `record-share-sheet`
- `public-record-page`
- `public-record-page-revoked`

Capture each state in light and dark, in English and Norwegian, at 390 and 1280
pixels. Also check the share link preview in WhatsApp and Messenger against
staging.

## Privacy and safety analysis

**Public evenings (D1–D3).** This is the first feature that shows one person's
plans to strangers. The main risks are:

- revealing where a specific person will be
- harassment
- unwanted people arriving at the evening

The proposal reduces these in four ways:

- Approval comes before any names or full stops are shown.
- No live location is ever shown.
- The default stays _Only invited_.
- The host can report, remove, block and cap the group, and the emergency pause
  covers discovery too.

What remains open: a host who approves a stranger shares everything that
members see from then on. Open questions 1 and 2 decide how cautious the first
release should be.

**Public share links (D6–D7).** A link leaves Gaute's control once it is posted,
and Ghost mode and blocks cannot apply to it. The page therefore:

- never shows venue names while the evening is live
- hides venue names by default
- shows only a first name
- can be revoked

The share sheet states plainly that anyone with the link can see it.

**Popular routes (D9).** These inherit the heatmap's five-contributor rule and
its accepted risk of profile farming.

## Verification for each phase

- Unit and Convex tests in `tests/*.test.ts`, using `tests/convex-fixture.ts`
  and `tests/group-harness.ts`. They cover private, ghosted, blocked, withdrawn
  and deleted activity.
- `npm run check` and `npm run test:integration`.
- Visual review: run `npm run review:capture` and `npm run review:gallery` on
  the states listed above.
- A manual run on web and the Android development client against the isolated
  local phone-test backend.
