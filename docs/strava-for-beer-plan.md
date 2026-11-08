# Gaute: Strava for beer

Status: implementation in progress. See [validation and remaining work](strava-for-beer-validation.md).

Updated: 22 October 2026.

## 1. Product direction

**Find a good place, see who is out, join your friends, and remember the evening — without signing up.**

Combine Gaute's existing venue and price discovery with persistent friendships, voluntary venue check-ins, shared evenings, and a personal map of places visited. Borrow Strava's useful patterns of activity, exploration, and memories while giving Gaute its own purpose: helping people meet in person.

The main loop is:

1. Explore places and prices or open Tonight.
2. See a friend's shared check-in, destination, or invitation.
3. Choose to join them.
4. Use an optional shared evening to coordinate stops.
5. Keep a personal memory, with an optional shared recap later.

Support the planning loop before anyone is out: ask selected friends **Who's up for a beer?**, choose tonight or a future date, collect responses, and turn the agreed plan into a shared evening.

Gaute must also work with no friends on the service. Prices, venue discovery, saved places, routes, and a private visited map provide value from the first use.

### Confirmed requirements

- No signup, email, phone number, or Apple/Google connection is required for core or social use.
- No user-uploaded photos, videos, audio, or other media. Visits, maps, plans, and text-based evening history provide the social experience.
- Apple and Google linking are optional future recovery and multi-device features.
- Friends persist across different evenings and groups.
- Users can ask selected friends about tonight or another date and organize private events without account linking.
- Calendar connection is an optional **Connect calendar** action followed only by required provider/system authorization. After connection, eligible events and their changes synchronize automatically without per-event exports, copied URLs, desktop setup, or app-specific-password instructions.
- Maps help users see friends' shared activity and discover places.
- Users can choose Ghost mode for a night or until they turn it off.
- Ghost mode belongs in the first social release, not a later privacy enhancement.
- Use 06:00 as the common end of the night for shared check-ins, availability, destinations, and the **Tonight** Ghost mode duration.
- Start community heatmaps with **All time** as the only period while the user base grows. Accumulated participation makes this more useful than activity ageing out each month; reconsider shorter periods later.
- Existing price discovery and evening planning remain useful.

### Confirmed scope clarification

Data export (including an in-app **Export my data** action), account merging,
full multi-device synchronization, text-based recaps/reactions and the community
heatmap remain required parts of the complete implementation plan. Deliver them
through the phases below; they are not a deferred or optional backlog. Completing
only the initial pilot does not complete this plan.

Exclude manual guest backup files and file-based import/restore. A data export is
for accessing one's data; it does not contain reusable session credentials and is
not a guest-identity backup or import format. Keep authenticated data requests,
deletion, stable guest sessions and browser-to-app transfer. Preserve both
identities/data when transfer encounters a populated destination; the deliberate
merge/switch flow is separately required.

Photos, video, audio and other user media remain excluded. Apple Calendar stays
disabled until approved access and provider lifecycle validation are available.

### Proposed decisions to validate

The timezone and daylight-saving handling of the agreed 06:00 night boundary, community heatmap publication delay, sparse-data threshold, authentication integration, guest-session handoff, exact calendar connectors and permission scopes, detailed schema, and final screen layouts are proposals. They are not implementation facts or additional user-approved requirements. Change them after technical validation and pilot feedback without weakening the confirmed requirements. Apple calendar updates while Gaute is closed are an explicit technical proof requirement, not an assumed platform capability.

## 2. Existing foundation and scope

The current application already has an Expo/React Native and web interface, Expo Router navigation, MapLibre maps, a reviewed venue catalogue, self-hosted Convex, shared groups, invitations, venue check-ins, journey state, private rating rounds, payments, notifications, and a durable offline outbox.

The main gap is a persistent person-level identity and social graph across groups. The current device-local display name and group-member credentials do not themselves establish that identity.

Retain the existing stack and extend it. Keep private group features private during migration. Do not replace catalogue research with inferred popularity or treat a published price as a verified purchase.

Related repository guidance:

- [Navigation](navigation.md)
- [Shared groups and synchronization](sharing.md)
- [Analytics and consent](analytics.md)
- [Deployment](deployment.md)

The first public pilot combines the social foundation with private events and optional automatic calendar connection: phases 1 and 2 below. Phase 1 alone is an internal test slice, not the complete public product. Public people search, contact uploads, direct messaging, background location tracking, public individual presence, algorithmic recommendations, and citywide occupancy estimates remain excluded. Text-based recaps, reactions, and public heatmaps follow the initial meetup experience. Photos and other user media are excluded.

## 3. Identity without signup

### First use

Open directly into the app. Allow catalogue browsing and local planning without waiting for authentication or a network connection. Establish a device-backed anonymous session when online functionality needs one, and reuse it rather than creating a new person each launch.

Ask for a display name when someone first interacts socially. Names need not be unique. Invite identifiers and stable internal IDs distinguish people. Do not request location, notifications, or identity-provider access before the corresponding action needs it.

An anonymous session still authenticates ownership on the backend. A public user ID, display name, invite URL, or knowledge of another person's venue is never sufficient to act as that person. No account connection does not mean that stored social records are unidentifiable or public.

### Stable ownership

Give each person a stable Gaute identity, separate from authentication-provider user IDs. Friends, blocks, visits, group-member links, settings, and ownership refer to that Gaute identity. Device sessions and optional provider connections grant access to it.

Store native session credentials securely; use an appropriate supported browser session mechanism on web. Validate persistence, renewal, expiry, revocation, browser storage loss, and provider behaviour before selecting the integration. Never rely on reinstall preserving credentials as a recovery feature.

If a session expires, renew using the supported mechanism. If credentials are genuinely lost, do not silently claim the old identity or overwrite locally held history. Explain the recovery choices and keep local data available for an explicit transition.

### Optional Apple and Google linking

Offer a dismissible settings action: **Back up and sync your Gaute**. Explain that connecting Apple or Google lets users restore access and use another device. Browsing, friendship, check-ins, and Ghost mode remain available without linking.

Unlinked identities may already have server-backed social data. Linking provides a recovery method; it does not make previously local or private activity public. Explain that losing an unlinked device or clearing its credentials can mean losing access to that identity.

Handle three flows explicitly:

1. First connection: attach the recovery method while preserving the stable Gaute identity.
2. Restore on an empty device: open the previously linked identity and synchronize permitted data.
3. Existing guest activity on the new device: offer a deliberate switch or merge, with a preview of affected data. Do not combine identities solely because names or unverified email strings match.

Design merges as authenticated, idempotent operations. Preserve blocks and the more restrictive privacy choices, deduplicate friendships and visits, retain valid group permissions, revoke superseded sessions where appropriate, and avoid replaying old notifications. An interrupted or retried merge must not lose ownership or broaden an audience.

### Authentication candidate and technical proof

Evaluate Better Auth with the Convex integration first. Anonymous authentication is listed as a supported plugin, and an Expo integration is documented. This is a candidate, not a validated dependency decision.

Better Auth's anonymous linking flow can create a different authentication user and delete the original anonymous record. Map that transition to the stable Gaute identity explicitly; do not assume unchanged authentication IDs or automatic domain-data migration.

Before committing to the integration, prove compatible pinned versions, self-hosted HTTP/auth routing, native and browser session storage, guest credential longevity, optional Apple/Google restore, and interrupted linking/merge recovery. Do not build a custom OAuth implementation to bypass an integration problem.

### Joining before installation and continuing in the app

Friend and event invitations must work for someone who has never used Gaute. Open an authorized invitation in the installed app where supported, or provide a mobile web flow that lets the recipient choose a name and respond without installing or connecting a provider. Share links through the existing system share/copy flow; Gaute does not send external messages on the user's behalf.

Treat ordinary event links, friend requests, event invitations, group capabilities, and identity handoff as separate link types. A newly invited event participant need not become a friend. Scope external invitations to the intended event, make them revocable and bounded, and require an explicit claim/join action. A link preview or scanner visit must not consume the invitation, accept a friendship, or create an RSVP. Show a safe unavailable state for expired, revoked, cancelled, or inaccessible invitations without exposing private details. Keep preview metadata generic and capabilities out of analytics and server access logs.

A web guest and a fresh app installation are otherwise different identities. Proposed solution: an explicit **Continue in the app** handoff that requires the active source session, an expiring single-use authorization, destination confirmation, and safe credential persistence. It transfers the stable identity; it must not place reusable session credentials in a public invite or silently merge a pre-existing destination identity. Initially make this a transfer, with source revocation only after successful completion, rather than introducing general multi-device guest sessions. Preserve a usable source on failure. This is device transfer while access still exists, not recovery after losing the original session. Validate it in phase 0 and include it before promoting browser guests to the app; otherwise keep the user in the working browser flow and disclose the identity boundary.

## 4. Persistent friends

Friendship is independent of a group or an evening.

- Connect through revocable invite links and QR codes with a mutual acceptance step.
- Support pending, accepted, declined, removed, and blocked relationships.
- Joining a group can offer **Stay connected**, but never creates a friendship automatically.
- Let users mute activity, remove friends, block people, and report abuse without provider linking.
- Start without contact uploads or searchable public profiles.

Friend invitations and group invitations grant different permissions. A group invite cannot reveal a person's unrelated friends, private history, or device credentials. Bound invite lifetime and request volume; handle replay, revocation, and repeated requests safely.

New friends see future friend-shared activity by default. Older history is shared only through a separate deliberate action; friendship never grants existing private event invitations. Removing a friend withdraws friend-derived access. Access from an explicit event invitation or group membership is separate and remains subject to its own removal rules. Blocking stops direct invitations and notifications in both directions and removes personal activity/presence access through friend and shared-group projections. It does not evict either person from a shared event or erase third-party bookkeeping; offer clear leave/remove controls. Unblocking never restores a friendship automatically. A group role cannot bypass a block or Ghost mode.

## 5. Intent, destination, presence, and history

Treat these as separate states with separate sharing and expiry rules:

- **Intent:** up for a beer tonight, without a venue.
- **Destination:** heading to a selected place, with an optional ETA.
- **Presence:** explicitly checked in at a venue at a particular time.
- **History:** a personal record of a visit, whether or not it was shared.

Check in directly from a venue; no shared plan is required. Allow manual venue selection without location permission. Use foreground location only to suggest nearby catalogue places, never as proof of attendance. No continuous or background tracking is needed for the first release.

Nightly lifecycle:

- One active venue per person; a new check-in ends the previous active presence.
- Shared check-ins, availability, and destinations end at the night's next 06:00 boundary, unless ended earlier through **Leave**, **Stop sharing**, cancellation, or a replacement status.
- Display the exact end time. Checking in late in the night still ends sharing at 06:00; it does not start a rolling duration or carry the status into the following night.
- An ETA passing can make a destination overdue, but never implies arrival. Clear any remaining destination at 06:00.
- Every active view displays the original check-in time or status freshness. Prefer **Checked in at 22:30** over an assertion that someone is physically still there.
- At 06:00, end active sharing without deleting visit history, saved plans, or evening records. Do not automatically start sharing for a new night.

Use the same night-window calculation for these states and **Tonight** Ghost mode. Proposed timezone handling: capture the IANA timezone at the first live sharing action or Ghost activation establishing the user's night and reuse it for that night's actions. Creating, viewing, or responding to a future event does not start or extend a live sharing night. A nightlife day runs from 06:00 to the following 06:00; before 06:00, the boundary is that same morning. Freeze the resolved absolute expiry so travelling or a delayed replay cannot extend it. Test daylight-saving transitions and show the timezone to the user.

For social check-ins, show the audience before publishing: **Only me**, **this evening's group**, or **friends**. A private visit is the safe initial state until the user deliberately selects a shared audience. Remember an explicitly selected preference and keep it visible. Group sharing never implicitly means sharing to every friend.

Expiry removes active presence; it does not automatically delete a private visit. Users can edit or delete history independently. Only a person can publish their own attendance; a group organizer cannot check everyone in or override an individual's visibility.

Offline visits retain their event time and are visibly pending where relevant. On reconnection, validate event age, the original night's 06:00 expiry, identity, audience, blocks, and the current privacy policy before any publication. Never calculate a new night boundary from the replay time: a check-in from a finished night may become history but cannot restore active presence. An old check-in must not become a fresh arrival or generate a delayed check-in alert. Client times are bounded and untrusted; use server receipt time and validation to prevent fabricated future presence.

## 6. Ghost mode

Ghost mode means using Gaute without broadcasting the evening. It controls social disclosure, not just map-marker rendering.

### Controls and duration

- Offer **Go invisible tonight** prominently in Tonight and on the profile.
- Also offer **Until I turn it off**.
- Show **Ghost mode on** persistently to the user, including on check-in and sharing surfaces.
- Show the exact end date and time before activation and while enabled.
- Persist the setting across restarts. Once identities support multiple devices, synchronize it across all sessions.
- Friends see no Ghost mode badge, enable/disable event, or special notification. There is simply no shared presence.

**Tonight** Ghost mode uses the same 06:00 boundary and frozen night timezone as check-ins, availability, and destinations. If no night exists yet, enabling it establishes the night using the proposed calculation in section 5. The same night window defines retrospective hiding scope. **Until I turn it off** remains active beyond 06:00; only the explicitly night-limited option expires automatically. Test timezone and daylight-saving handling before release.

### Behaviour while enabled

Hide the user's active venue, destination, and availability from both friend and group presence projections. Suppress new automatic feed entries, check-in notifications, activity summaries, and contributions to community popularity or heatmaps for the hidden period. Do not expose the same information through counts, recent-visitor lists, arrival indicators, push payloads, deep-link previews, or public responses.

Private visits, saved places, personal routes, price browsing, and private notes continue to work. Private history is optional and does not require background location collection. Hidden records do not appear in friends' historical views or later shared recaps without a new explicit sharing choice.

An organizer's **We're here** action can update the group's chosen stop, but cannot assert a ghosted member's presence. Group membership alone is not evidence that someone attended. Shared counters, travel actions, ratings, or payment controls that expose the actor or their attendance require the same audience-aware treatment as other deliberate shared actions; passive private logging must not update identifying shared projections.

### Enabling Ghost mode mid-evening

On server acknowledgement, withdraw active presence and hide the current night's previously shared check-ins and derived attendance from future reads. Invalidate affected feed entries and summaries, cancel pending disclosure jobs, remove ineligible aggregate contributions, and refresh connected viewers. If delayed offline visits or a corrected time put an already published contribution into the hidden night, invalidate that publication and recompute it too. Retain private history if the user wants it.

A device going offline cannot immediately retract data already stored on the server. Apply Ghost mode locally immediately, queue its policy change ahead of outgoing social events, and show **Waiting for connection to hide your shared activity** until acknowledged. Never claim that remote hiding has completed while offline. When receiving a privacy change, purge affected cached shared data; another person's offline cache or a screenshot cannot be recalled.

Previously delivered notifications and information already seen cannot be undone. Explain that limitation where someone enables the mode after sharing, without making repeated activation a cumbersome warning flow.

### Explicit exceptions

An action such as **I'm coming**, sharing a text recap, a shared payment update, or joining a visible group interaction can intentionally reveal information. Before sending, show the actual audience and what will be revealed, with a clear cancel option. Ask for this confirmation because Ghost mode is active, not because provider linking is missing.

An exception applies only to the selected action and its disclosed fields. It must not disable Ghost mode, start unrelated presence sharing, publish private history, or opt the user into heatmaps. Do not tag or expose another participant without their approval, and never let group organizers grant exceptions for someone else.

### Ending the mode

Expiry or manual disablement allows future deliberate sharing. It never backfills hidden events, resends suppressed alerts, restores old check-ins to shared feeds, or republishes the current location. A new explicit sharing action is required.

Retain the hidden period's privacy decision on its records independently of the current toggle. Otherwise a setting change could accidentally expose the entire evening later.

### Enforcement

Keep a server-owned privacy revision and validate it at mutations, queries, feed materialization, aggregate computation, history access, and notification delivery. Apply privacy changes and withdrawal state atomically where possible. Stale offline operations and other devices must not overwrite a newer Ghost policy or turn old hidden records public. Reconcile state before permitting a conflicting disable operation.

Queued jobs must recheck authorization immediately before external delivery. Minimize sensitive push content because delivery already handed to the push provider cannot be recalled. Ghost mode is not a promise to conceal a person from their chosen friends after they explicitly share an exception.

## 7. Maps and navigation

Keep Explore, Prices and Tonight, with Friends immediately after Tonight for shared check-ins, destinations, activity and the friends map. Tonight owns invitations and plans. Keep Ghost controls accessible in both Tonight and Friends. Use Expo Router for destinations and keep shared non-route code outside `src/app/`. Preserve tab state, map selection, filters, and navigation history when opening sheets.

Within Explore, offer focused map views:

- **Places:** existing venue and price discovery, filters, and saved places.
- **Friends:** permitted recent presence and destinations, grouped by venue.
- **My places:** private visit history and saved places.
- **Popular:** one **All time** community heatmap, showing only venues with enough eligible data. No period selector is needed at launch.

Friends markers distinguish a timestamped check-in from a destination. A selected venue opens a sheet showing permitted participants, freshness, prices with their existing provenance, directions, **I'm coming**, and invitations. Avoid crowding small screens with every price and avatar at once; cluster by venue and reveal details on selection. Provide an equivalent accessible list.

Use existing MapLibre sources, layers, and clustering. Reserve richer React avatar markers for a bounded friends dataset. Keep common map-data preparation shared between native and web, with platform-specific rendering where necessary. Query bounded city/viewport datasets and avoid downloading a global social graph or every historical visit.

Preserve canonical venue IDs and aliases across catalogue corrections, merges, and removals so visits and events remain usable. Keep a historical name snapshot for memories; identify closed/removed venues as historical rather than current recommendations. Show price provenance and unknown/outdated opening information instead of promising a venue will be open on an event date. Allow a free-text meeting place outside catalogue coverage, without inventing a map position, verified price, or heatmap venue; match it to a canonical venue before treating it as an eligible venue visit.

Tonight becomes the social centre: friends who chose to be visible, event invitations and responses, **Ask friends**, upcoming plans, the Ghost control, and the active evening. Keep tonight's plans prominent and future events in a compact **Upcoming** section. Preserve stops, people, ratings, and payments inside shared evenings. With no activity, offer invitations and personal planning; do not fabricate popularity or people.

## 8. Events, feed, shared evenings, and history

### Ask friends and make an event

Treat an event as the lightweight planning stage of an evening. A user should be able to send **Who's up for a beer tonight?** or **Beer on Friday?** without choosing a venue or building a route first.

First version:

1. Tap **Ask friends** from Tonight.
2. Choose **Tonight** or a specific future date, with an optional time.
3. Select friends or deliberately invite an existing group. Show the recipients before sending.
4. Optionally add a title, short note, and venue; **Decide later** is valid.
5. Send a private invitation that creates a tentative event immediately.
6. Recipients answer **I'm in**, **Maybe**, or **Can't make it**, and can change their response. No reply remains **No response**; it is not a decline.
7. The organizer can confirm the plan, set or update the time and venue, or cancel. There is no automatic minimum attendance or signup requirement.

Example: someone asks five friends about Friday, sees two **I'm in** and one **Maybe**, then confirms a 19:00 meeting at a selected bar. The event becomes the starting point for that night's shared plan. Other invitees remain free to respond or decline.

Use a single chosen date in the first version. A multiple-date availability poll is a later enhancement if groups repeatedly need it. Include optional **Connect calendar** once, then synchronize eligible events automatically. Direct provider/device integration is part of the calendar work, not a deferred substitute for a manual subscription. Defer recurring events, a public event directory, two-way calendar editing, and a separate chat system.

### Event lifecycle and permissions

Keep event state explicit: tentative, confirmed, cancelled, or past. Individual responses are separate from the event state. Confirmation is an organizing decision, not acceptance on behalf of invitees. Record scheduled date/time, the event's IANA timezone, creator, invitation scope, responses, revisions, and an optional linked shared-evening ID.

Future events survive daily 06:00 resets. That boundary clears the current night's live availability, destinations, and check-ins; it must not delete next Friday's invitation or response. Resolve an event's own night from its scheduled date/time and timezone, and retain it as past planning after that night ends. A date-only Friday plan belongs to Friday's nightlife day, ending Saturday at 06:00; a specific Saturday 01:00 meeting still displays its actual calendar date/time. Keep these values consistent with calendar export. Show the full date and timezone rather than an ambiguous weekday label alone.

Version date, time, and venue changes. Moving the date or start time marks prior positive/maybe responses **Needs reconfirmation** and excludes them from confirmed participation counts until the person responds again. A venue change is prominently shown with a notification, not silently accepted as the old venue. Permit withdrawal of a response, leaving an event, and organizer cancellation. Only the organizer edits or cancels the plan; invitees control their own responses. In the first version, deleting the organizer's identity cancels their future events and suppresses reminders; it never silently promotes another participant or keeps a deleted person as organizer. If an unlinked organizer loses access without deleting the identity, attendees can still leave and the event becomes past normally; a matching name is not an ownership-recovery mechanism.

An **I'm in** response indicates intent, never physical attendance. Creating or confirming an event, accepting an invitation, or reaching the scheduled time must not create a visit, check someone in, place them on the friends map, or contribute to the heatmap. Only deliberate check-ins establish actual attendance. Link the event to a shared evening idempotently, reusing existing plan and permission machinery without granting invitees editor or administrator rights implicitly.

Keep event details and responses limited to the explicitly invited audience. Do not broadcast invitations to every friend or publish the entire recipient list by default. The organizer can see response management; invitees see only participant information those people agreed to share. Adding an invitee cannot silently widen existing response visibility: disclose the new audience and recheck affected consent before exposing names or responses. New friendships do not grant access to existing events. Invite links, if supported, are revocable and explicitly grant event access; they are not permanent public event pages.

Enforce blocks, event authorization, response ownership, and removal on reads and mutations. Only the respondent can set their response. An organizer cannot publish someone else's attendance or override Ghost mode. While ghosted, sending an invitation or response requires the existing per-action audience confirmation; the exception covers only that event action. Hide current-night availability and attendance projections without broadcasting a Ghost status, deleting future commitments, or changing a response to **Can't make it**. An event invitation never reveals the organizer's current venue by itself.

Send one invitation notification, concise updates when the plan materially changes or is cancelled, and a configurable reminder near the event. Deduplicate retries and suppress obsolete reminders after cancellation, removal, blocking, or schedule changes. Respect quiet hours and existing privacy rules; do not notify the whole group on every RSVP toggle. A push link opens the latest authorized event state.

### Calendar support

Include calendar support with the event feature. Inside Gaute, use the existing Tonight and **Upcoming** agenda rather than building a separate full calendar screen initially. Keep invitation handling, responses, reminders, and the authoritative event details in Gaute. Calendar integration is one-way automatic synchronization from Gaute; external edits do not change the Gaute plan or RSVP.

The user-facing contract is **Connect calendar** followed by the provider's required account selection/authorization or system calendar permission. Those screens cannot legitimately be bypassed; one-button setup means one primary Gaute action, not silent access without consent. Detect the platform and offer an appropriate integration without sending the user to a desktop or instructions page. Once authorized, create/select the supported Gaute destination automatically where possible and show **Connected** only after a verified connection. No subscription URL copying, app-specific passwords, file imports, or per-event confirmation is the normal workflow. Manual exports do not satisfy this requirement.

Synchronize confirmed upcoming events the user organizes or has answered **I'm in** to, rather than every invitation. Automatically add, update, and cancel/remove managed entries when event state, attendance intent, or access changes. A rescheduled event needing reconfirmation becomes tentative, never a renewed acceptance inferred from the old response. Preserve stable provider entry IDs, a Gaute event/revision mapping, and bounded cancellation records so retries and multiple devices do not create duplicates. User edits or deletion of an external entry never alter RSVP; define a suppression/conflict rule before implementing reconciliation so the app does not repeatedly recreate something the user removed.

For Google Calendar, validate direct OAuth authorization and the `calendar.app.created` scope, create a dedicated user-owned Gaute calendar, and use backend jobs for event writes. The official API supports creating a secondary calendar with that scope and managing events on app-created calendars. Keep provider refresh credentials protected on the server; use durable idempotent jobs, retries/backoff, current authorization checks, and a last-successful-sync cursor. Reconcile missed updates and provider revocation without requiring per-event user work. Complete provider consent/verification and refresh-token lifecycle checks before release.

For Apple Calendar, prototype the supported iOS EventKit/Expo calendar integration after system permission, including calendar selection/creation and later modification/deletion of the same entries. Native event access and a device permission flow are documented; they are not proof that Gaute can run whenever a remote event changes. Test foreground, background, terminated/force-quit, offline, and cross-device behaviour. A local writer that catches up only when Gaute opens is not equivalent to unattended server-side calendar sync. If reliable closed-app updates require supported iCloud authorization or another approved cloud connector, verify Gaute's eligibility, actual API access, credential lifecycle, and mobile authorization before choosing it. Apple's documentation mentions access for supported third-party apps, but does not by itself establish that this project has that access. Do not assume Sign in with Apple grants calendar access. Manual subscriptions, app-specific passwords, or an unsupported cloud API are not accepted substitutes; record any unproven Apple capability as an implementation blocker before claiming the requirement is met.

Request the least provider/system access that supports creating and maintaining Gaute entries. Do not assume write-only native permission supports enumerating/creating a dedicated calendar or later reconciliation; verify exact platform and OS-version constraints. If the required permission technically exposes other events, state that accurately in the consent explanation and keep the app's collection/processing limited to its own managed entries. Do not promise narrower technical permission than the platform grants. The first sync may require a native dependency/build; follow the existing manual native-release rules rather than forcing an OTA-compatible claim.

Calendar authorization is optional and independent of Gaute identity recovery. It must not silently link a Google/Apple login to the guest identity for backup, merge identities, import appointments, read free/busy, or change friends. Users without calendar authorization retain full event functionality inside Gaute. Expired/revoked access may require explicit reconnection; present that status honestly rather than promising access can never need renewal. Automatic background sync must keep working without a live guest browser/app session where the chosen connector supports it.

Include only event title, authorized venue, date/time and timezone, and an ordinary Gaute event link that still requires access checks. Exclude invite capabilities, friends lists, private responses, live check-ins, visit history, and Ghost mode state. At connection, explain which future commitments will synchronize and that the destination calendar may be shared. Keep hidden current-night attendance out of projections, respect explicitly shared event-action exceptions, and do not erase unrelated future commitments when tonight's Ghost mode starts. The chosen sync policy covers later eligible events without extra calendar confirmations; Ghost exceptions still apply to the original social action. Recheck privacy before queued writes and propagate applicable withdrawal to managed entries.

Support **Disconnect**, clear reconnect/error state, and an explicit policy for keeping or removing previously managed entries. Stop pending writes immediately on disconnect, process any user-authorized cleanup while permission still exists, then revoke/remove connector credentials. Never delete or overwrite unrelated calendar content. Explain that entries already downloaded or shared by the destination calendar cannot be recalled universally.

Use stable non-secret entry identifiers, event revisions, correct all-day end-date semantics, timezone handling, and escaped user text. Date-only plans use all-day entries with **Time to be decided**, not an invented start time. Calendar duration must not imply attendance or override the 06:00 sharing lifecycle. An event link opens the authorized event without requiring matching identity providers. Retain Gaute's inbox/push for last-minute changes and define/test sync latency rather than advertising instant delivery on every platform.

### Activity and shared history

Start with a chronological friends feed of availability, check-ins, permitted event invitations, and later deliberately shared recaps. Private event updates remain restricted to their invitees rather than becoming general friend-feed posts. Prioritize opportunities to meet. Collapse closely related updates into an evening rather than generating an activity entry for every counter tap or venue edit. Do not introduce ranking or engagement-driven ordering in the first release.

An evening can contain its ordered stops, approved participants, optional text notes, optional beer choices or ratings, and reactions. Keep existing private rating-round rules intact. Selecting a beer or submitting a rating is never necessary to check in or participate.

Personal history and published recaps are different records or projections. Tagging requires participant approval before exposing attendance to a wider audience. A recap must recheck current audiences, blocks, Ghost periods, and ownership at publication and read time; it is not a snapshot that bypasses later privacy decisions.

Add text-based recaps and reactions after the basic meetup loop. Do not add photo, video, audio, attachment, or gallery features, or media upload/storage infrastructure. General comments and direct messaging can remain outside the initial scope.

Celebrate places discovered, neighbourhoods explored, favourite spots, routes, and memories with friends. Keep beer counters optional; avoid consumption leaderboards, quantity challenges, or drinking streaks.

## 9. Personal maps and community heatmaps

### Personal exploration first

Show visited venues, dates, favourite places, and evenings. Ghosted visits may appear in the owner's private map. This feature works with one user and provides useful history without publishing anyone's location.

### Friends' discovery next

Show only historical visits or recommendations deliberately shared with the viewer. Distinguish historical discovery from current presence. New friends do not gain retrospective access automatically.

### Community popularity later

Aggregate eligible visits by venue across **All time**, counting distinct contributors rather than drinks or repeated check-ins. This is the only community heatmap period at launch: activity can accumulate while the user base grows instead of ageing out of a thin monthly dataset. Contribution is a separate opt-in, independent of friend sharing and analytics consent. Private, group-only, ghosted, deleted, and withdrawn records are ineligible.

**All time** covers eligible recorded visits since community contribution began, not curated venue data or invented historical attendance. Do not build a period selector or monthly aggregation for the initial release. Reconsider a recent-activity period only once sustained participation would make it consistently useful and privacy validation supports it.

Define the collection start and consent notice before recording contributions. If contribution is offered during the pilot, explain that it is for the future public all-time map and keep output unpublished until release checks pass. If it is introduced later, start at that point; never automatically backfill old visits merely because a heatmap launches or someone enables the preference. Historical contribution requires a separate explicit selection that still excludes private and ghosted periods. Heatmap work can follow the pilot independently of text-based recaps; it does not need those later features or a dense monthly dataset.

Proposed publication policy: refresh the heatmap daily, with the most recent 24 hours excluded and the exact covered dates visible. Suppress venues with fewer than five distinct eligible contributors across eligible all-time activity. These are starting product parameters, not proof of anonymity; assess sparse venues, repeated publications, and differencing attacks before enabling public output. Do not expose arbitrary time filters that isolate a visit. Withhold unsafe results even though the period is broad.

Maintain an idempotent contribution ledger so repeated check-ins do not inflate a venue and deletions or withdrawals invalidate the relevant published data. Deduplicate each contributor across the full eligible history, including visits spanning different nights or months. Recompute affected aggregates and update caches after deletion or withdrawal. **All time** describes the display period, not indefinite raw-data retention; it must still honour deletion, withdrawal, and the retention policy. Identity merges must not double-count a contributor. Do not treat anonymous identities as guaranteed unique humans; assess abuse before describing counts as people.

Publish aggregate points suitable for MapLibre heatmap rendering; do not send underlying user identities or raw visits to the public client. Label the result **Popular with Gaute users — all time**, explain the covered dates and update time, and offer venue circles/list results when a heatmap would obscure sparse data. It represents accumulated eligible visits, not recent activity, actual occupancy, or continuous movement.

## 10. Privacy, moderation, and notifications

Use a shared server-side authorization policy across direct reads, live subscriptions, feeds, history, exports, and notification jobs. Check current identity, ownership, relationship, group role, event audience, hidden-period policy, and blocks. Client visibility toggles are not access control.

Store enough audience information to prevent newly accepted friends from seeing older activity by accident. Visibility reductions withdraw access to applicable historical content. Broader sharing requires a deliberate action and cannot override another person's restrictions.

Ship blocking, reporting, muting, and identity deletion for unlinked users in the first social release. Reuse group-reporting experience where appropriate while adding person-level moderation and rate limits. Define report handling, retained moderation evidence, retention periods, and deletion/export behaviour before the pilot. Distinguish shared group bookkeeping that must remain consistent from personal attendance that must be hidden or removed.

Expose **Export my data** and **Delete my Gaute data** to the authenticated guest as well as linked users. Keep a discoverable authenticated data-request/support route. Export must exclude reusable credentials and other people’s private data. Manual guest backup files and file-based import/restore are excluded; export does not restore identity or replace secure browser-to-app transfer. Complete deletion as a durable tracked operation: revoke sessions and invites, cancel future owned events, hide personal content, and clean aggregate contributions and caches. Document narrowly retained moderation/transaction records and backup ageing; restore procedures must reapply deletions before serving restored data. Choose a written retention policy before the pilot, including abandoned unlinked identities, instead of treating missing recovery as permission to keep data forever. If a guest has lost all credentials, do not let someone claim or delete that identity solely by supplying its display name.

Extend existing Expo push delivery, retries, and receipts. Prioritize direct invitations; make friend check-in alerts opt-in and configurable. Support quiet hours, grouping, deduplication, per-friend muting, and multiple devices. Use bounded, detailed lock-screen text for currently authorized activity: actor, shared place and event details; never invitation credentials, private notes or GPS coordinates. Resolve notification links through current authorization, not cached payload details.

Before sending, recheck event freshness, Ghost policy, audience, friendship, blocks, and recipient preferences. Drop stale alerts instead of sending them after reconnect or recovery. Use short-lived, minimal payloads and rate limits for invites and anonymous identity creation.

Make a persistent in-app inbox the reliable record of invitations, event changes, and unread updates. Reconcile it on launch/reconnect; push is only a delivery convenience, not proof someone saw a message. The current web client explicitly has no push support (`src/lib/notifications.web.ts`), and native users may decline permission. Keep all event flows usable in those cases: show the limitation, provide in-app updates, system-share links, and calendar export/reminders. Do not promise background web reminders or require an email address to compensate. Browser push, if later needed, is a separate service-worker and permission project, not an automatic result of extending Expo push.

Keep operational social data separate from optional analytics. Preserve existing consent requirements. Do not send identities, friendship graphs, venue IDs, GPS, invite capabilities, Ghost choices, or private content to analytics. Instrument only approved coarse events, and use opt-in pilot feedback where measurement would otherwise require sensitive correlation.

## 11. Backend and synchronization design

### Domain records

The following responsibilities are proposed; final table names and indexes belong to implementation design:

- Stable Gaute identities and private preferences.
- Authentication mappings and device-session associations, using the selected auth integration.
- Scoped invitation claims and expiring single-use session-transfer records, separate from reusable public event links.
- Friend requests, accepted relationships, revocable invitations, and directional blocks.
- Existing group-member links that prove ownership of current memberships.
- Privacy policy, revisions, hidden periods, and explicit per-action exceptions.
- Active availability, destination, and presence, separate from persistent visits.
- Private planned events, scoped invitations, per-person responses, schedule revisions, reminder jobs, and optional shared-evening links.
- Separately authorized calendar connections, protected provider credentials or native destination references, stable provider entry IDs/revisions, sync cursors/jobs, and bounded cancellation records, distinct from identity-recovery/session and invitation credentials.
- Evenings, stops, participant approvals, and existing group associations.
- Activity events and viewer-specific feed references if needed at measured scale.
- Notification preferences, registered devices, and durable delivery records.
- Persistent in-app inbox/read state independent of push availability.
- Aggregate contribution records, bounded venue statistics, and publication versions.
- Reports, deletion tasks, merge tasks, and recovery progress.

### Invariants

1. Provider linking never changes the stable ownership identity unintentionally.
2. Only the authenticated owner can publish their presence or approve attendance tagging.
3. A group administrator cannot override personal visibility, blocks, or Ghost mode.
4. At most one active venue is published per identity, and expired presence is never presented as fresh.
5. No read or secondary output expands an event's permitted audience.
6. Hidden-period records stay hidden after Ghost mode ends unless explicitly shared anew.
7. Duplicate operations, retries, restores, and identity merges do not duplicate visits or alerts.
8. Historical offline events cannot become fresh presence on reconnect.
9. Deleted or ineligible visits do not remain in public aggregates or shared history projections.
10. Browse and local planning work while social authentication or connectivity is unavailable.
11. Planned events and responses survive unrelated nightly resets and never imply actual presence, a visit, or a heatmap contribution.
12. An invitation audience or organizer change cannot publish another person's response or override their Ghost policy.
13. Previewing a link cannot accept an invitation, disclose private content, or transfer an identity.
14. Event rescheduling cannot reuse an earlier response as confirmation of a different date/time.
15. Privacy withdrawal, deletion, and restored backups cannot revive disallowed activity or pending disclosures.

### Realtime and expiry

Use bounded Convex reactive queries for friends, active evenings, and the visible feed page. Paginate history and activity; do not place an unbounded feed or social graph in a single document. Start with indexed, bounded friend-event reads for the pilot and measure query cost before introducing per-recipient materialized feeds.

Expire check-ins, availability, and destinations at their frozen 06:00 night boundary with scheduled mutations carrying the relevant record version, so an old expiry cannot clear a newer night's state. Use that same boundary for night-limited Ghost mode, while keeping indefinite Ghost mode enabled. Filter timestamps on server reads and hide expired state in clients too. Do not assume wall-clock passage alone will refresh every subscription. Reconcile durable expiry and delivery tasks after backup restore or downtime; preserve the current recovery patterns described in `docs/sharing.md`.

### Offline and privacy ordering

Extend the durable outbox using operation IDs, occurrence time, server receipt time, expected privacy revision, and publication intent. Prioritize privacy restrictions and deletions over queued disclosures. The server reevaluates permissions at application time and rejects stale privacy relaxations rather than trusting queue order alone.

Keep private history usable offline. Clearly distinguish pending social actions, stale cached presence, and confirmed sharing. Do not indefinitely retry expired invitations, arrivals, or notifications. Synchronize privacy state before a newly connected device begins publishing. Failed authentication must not create repeated replacement identities or lose the local plan.

### Existing group migration

Add the new person-level model alongside current capabilities. Prove possession of member credentials before associating a group member with a Gaute identity. Never infer ownership from a display name. Preserve viewer/editor distinctions, private scores, route ownership, payment consistency, and existing invite semantics.

Centralize attendance projections so older group snapshots and clients cannot leak a ghosted member through legacy fields. Version protocol changes as needed, sanitize all supported responses, and gate the social rollout until the privacy contract is true for those paths. Do not automatically republish existing private group history into a friends feed.

### Operations and rollout

Release behind server-controlled feature gates, using additive migrations and backwards-compatible projections where privacy permits. An emergency sharing switch must stop new disclosures and hide affected projections/jobs while preserving private history and catalogue access. Rolling back a UI must not turn server-side privacy enforcement off. Test the actual supported older clients and restore path, not just the new interface.

Set measurable limits and alert thresholds for subscription sizes, invite/identity creation, outbox lag, moderation queues, push failures, and aggregate rebuilds before broad rollout. Use metrics and redacted diagnostics rather than logging social payloads, precise location, invite capabilities, or session credentials. Measure mobile battery/network use and browser performance on realistic datasets. Assign a moderation/support owner and rehearse a report, a guest identity loss, a sharing incident, and a restore before the pilot.

## 12. Delivery phases and acceptance criteria

### Phase 0: validate the foundation

Prove the anonymous-session and optional-linking design against the exact self-hosted deployment, Expo SDK, and web/native clients. Record dependency pins, session lifecycle, privacy authorization, migration strategy, guest web-to-app transfer, and recoverability constraints. Prototype provider linking now to avoid a dead-end identity model; its public UI can ship later. In parallel, prove one-action Google calendar authorization and updates, including actual closed-app behaviour, required permissions, provider eligibility and native build implications. Investigate Apple authorization/update paths, but keep Apple Calendar disabled pending approval and its own successful lifecycle validation. Resolve unsupported connector assumptions before committing the event/calendar release scope; do not silently substitute manual setup.

Acceptance: a guest survives restart and supported renewal without a login screen; a second device cannot impersonate them; optional linking preserves stable ownership; merge retry is safe; local browsing works while auth is unavailable. No application dependency decision is final until these proofs pass.

### Phase 1: internal social foundation

Build stable guest identities, display names, friend invites/QR acceptance, direct private/shared visits, expiring presence, a friends map/list, direct invitations, **I'm coming**, and Ghost mode. Include mobile-web joining, validated app handoff where promoted, a persistent inbox, report, block, mute, data export/deletion, safe notifications, offline replay, and permitted existing-group links. Personal visit history is accessible in a basic list. Test internally before the event-complete public pilot.

Acceptance: two people with no provider connections can connect, share a venue check-in, choose to meet, and retain their own history. Either can hide the evening, and that choice is enforced on friend and group reads, jobs, and cached views after synchronization. Expiry, replay, rejection, and deletion behave consistently on native and web.

### Phase 2: events and the first public pilot

Add availability, **Ask friends** for tonight or a future date, private tentative/confirmed events, editable responses, upcoming plans, cancellation and schedule updates, event reminders, **Connect calendar** with automatic synchronization after required authorization, and conversion to a shared evening. Add chronological activity, grouped activity entries, and the initial personal visited map. Keep the existing plan, rating, and payment workflows accessible. Preserve obvious Ghost controls and audience labels on every new sharing surface.

Acceptance: a guest can ask selected friends about Friday, invite someone new through the browser, collect responses, confirm a venue/time, press **Connect calendar** and complete only required provider/system authorization, then use the event as a shared evening without signup. Subsequent eligible events, edits, cancellations, and withdrawals synchronize without copied links, desktop steps, per-event exports, or a separate recovery-account requirement. Validate Google authorization, actual background/closed-app behaviour, permissions, credential renewal/revocation, conflict handling, duplicate prevention, privacy withdrawal and reconnection states. Apple Calendar remains disabled until approved access and those same provider lifecycle checks pass; it does not block the Google-only release. Any unproven platform path remains blocked, not reported as automatically supported. Future invitations survive 06:00 resets; rescheduling requires reconfirmation; responses do not produce presence or heatmap data; audience changes, cancellation, organizer deletion, blocked users, Ghost exceptions, and stale reminders are handled safely. Users can coordinate from Tonight without constructing a route first; the feed remains useful and bounded; neither history nor group updates expose hidden attendance; web/no-push, empty, and offline states are honest. Complete phase 1's privacy and rollout gates before admitting pilot groups.

### Phase 3: recovery and shared history

Ship optional Apple/Google connection, restoration, multi-device settings synchronization, session management, and the explicit merge/switch flow. Then introduce reactions, participant approval, and deliberately shared text-based recaps in separately reviewable increments. Photos and other user media remain excluded.

Acceptance: users restore friends and history on another device without duplicates or widened visibility. A privacy restriction propagates across sessions. Shared history and text-based recaps obey authorization, withdrawal, deletion, and Ghost policies. No signup requirement appears for guests.

### Phase 4: community discovery

Introduce consented aggregate popularity as a single **All time** community heatmap. Publish qualifying venues as genuine eligible participation accumulates rather than requiring a dense recent-activity map across the city. Validate sparse-data protection, repeated releases, abuse resistance, deletion and opt-out removal, query performance, and explanatory labels before enabling public output. A period selector and shorter-period aggregates are outside this release.

After the event-complete pilot, this phase may run before or alongside phase 3; optional provider linking and text-based recaps are not prerequisites. Safe consented collection and aggregate publication checks are prerequisites. Do not reinterpret the phase number as a requirement to wait for every memory feature.

Acceptance: one all-time heatmap is available without a period selector; contributors are deduplicated across nights and months; private and ghosted activity never contributes; output contains no individual visit records; sparse results stay unpublished; withdrawals update the heatmap; the product makes no recent-activity or occupancy claim. If no venues qualify, show an honest insufficient-data state and keep personal discovery useful. Shorter periods require a later product decision based on sustained participation.

## 13. Verification and pilot

Test meaningful behaviour across native and web, including:

- Guest restart, storage failure, session expiry/revocation, and unavailable auth.
- First-time browser invitation/RSVP, safe link previews, expired/revoked/forwarded links, and web-to-app handoff interrupted before or after destination credential persistence.
- Invite replay/revocation, duplicate acceptance, and identity impersonation attempts.
- Tonight/future event creation, duplicate invitations and responses, date/time/venue changes, audience changes, cancellation, removal, and reminders racing schedule updates.
- RSVP reconfirmation after rescheduling, date-only versus after-midnight dates, organizer deletion/lost access, participant withdrawal, and blocked people remaining in third-party groups.
- Future events surviving 06:00 resets, event timezone/DST handling, a response never implying check-in, and idempotent linkage to a shared evening.
- One-action calendar connection and required authorization success/cancel/denial, renewal/revocation, minimum actual permission scope, and no copied-URL/desktop/per-event setup requirements.
- Google backend synchronization and Apple foreground/background/terminated/offline/cross-device behaviour, native runtime compatibility, and honest reconnect/error/sync-latency states.
- Calendar automatic add/update/cancellation/privacy withdrawal, tentative/reconfirmation state, protected credentials, sync cursors and retries, duplicate prevention, external deletion/conflict handling, and disconnect cleanup limited to managed entries.
- Date-only calendar entries, timezone/DST correctness, safe text escaping, stable identifiers/revisions, sensitive-field exclusions, and reopening an event without an account-provider match or implicit recovery-account linking.
- Event response privacy, organizer permissions, new-friend access restrictions, and Ghost mode hiding current-night projections without cancelling future commitments.
- Every audience, block direction, group role, new-friend cutoff, and privacy reduction.
- The shared 06:00 reset for presence, availability, destinations, and night-limited Ghost mode; indefinite Ghost mode remains enabled and history remains intact.
- An old night's expiry job racing a new check-in, departure, ETA passage, clock skew, and replay after the original night ends.
- Ghost activation before/after sharing, offline activation, timezone/DST boundaries, restart, expiry, and no backfill.
- Ghost exceptions that reveal only the selected action; organizer and tagging attempts cannot bypass consent.
- Another device racing a Ghost change, queued pushes, feed materialization, aggregates, and stale caches.
- A delayed or corrected visit that would put an already published contribution into a ghosted period, and withdrawal of that publication.
- Offline check-in replay, duplicate operations, ordering conflicts, and stale notification rejection.
- Linking and merge interruption, duplicates, blocks, membership ownership, and recovery.
- Shared-history access/withdrawal/deletion, identity deletion, and removal of aggregate contributions.
- Persistent inbox recovery with push denied or unavailable, anonymous data export/deletion, backup restore reapplying deletions, and feature-gated rollout/rollback without privacy regressions.
- Canonical venue merges/removals, historical labels, free-text meeting places, and no invented price, position, or opening-hours certainty.
- All-time distinct-contributor deduplication across nights and months, sparse-data eligibility, deletion or withdrawal, and a single heatmap without a period selector.
- Screen-reader use, accessible lists, touch targets, denied permissions, long names, and English/Norwegian layouts.

For application changes, run lint, `format:check`, typecheck, and tests before declaring completion. Add integration tests where backend authorization, migrations, jobs, and the hosted API are involved. Verify mobile interactions through the available device workflow and web behaviour through the collaborative preview. Do not use production data for verification.

Pilot with a small set of existing friend groups in one city. Evaluate whether people join because of shared activity, groups return on later evenings, users understand audience/expiry, and Ghost mode behaves as expected. Collect explicit, consent-compatible feedback; do not collect hidden venue trails to prove engagement. Baseline and agree success targets before the pilot rather than inventing numeric adoption promises.

Keep price discovery useful throughout. Expand the pilot only when the meetup loop, privacy behaviour, and operational reliability are credible.

## 14. Release constraints

This document authorizes no implementation, dependency installation, deployment, PR, push, or native release. Each delivery phase should produce a reviewable change with its own validation evidence.

During implementation, read the installed Expo major version and matching versioned documentation before touching Expo, EAS, or React Native APIs. Use Expo-compatible installation, Expo Router, and config plugins rather than manually maintaining generated native projects.

Main pushes deploy web/API and OTA only. Production Android releases require an explicit manual workflow request and actual Android native input changes confirmed by fingerprint differences. Build only AABs for the current Play tester programme through the approved signing/build workflow. Do not publish standalone release APKs, restore legacy APK routes or runtime fallbacks, or force a same-runtime release.

Before a social release, review the public privacy notice, terms, reporting/support process, store data disclosures, and age questionnaire against the new identity, event, shared-history, and calendar behaviour. Preserve the repository's existing adult/alcohol positioning; provider linking is not age verification. Recheck current store requirements at release time rather than treating this plan or existing metadata as approval for the expanded product.

## 15. Open decisions before implementation

- Confirm anonymous-session persistence and recovery behaviour with the selected auth integration.
- Validate first-time invite landing/claim flows and secure guest web-to-app transfer without mandatory provider linking.
- Validate the stable-identity mapping and exact merge/rollback protocol before provider linking.
- Validate the agreed 06:00 boundary's timezone/DST calculation, visible timestamps, and early departure controls through mobile UX testing.
- Specify audience handling for existing group bookkeeping while someone is ghosted.
- Validate event audience changes, response visibility/reconfirmation, and date-only event night boundaries through mobile UX testing.
- Prove one-action Google calendar connection, including closed-app updates and required permissions/provider eligibility. Keep Apple Calendar disabled until its approval and lifecycle validation; keep calendar authorization independent of Gaute identity recovery.
- Define retained moderation evidence, identity/history retention, and deletion completion rules.
- Set public-pilot support ownership, performance thresholds, a kill-switch runbook, and backwards-compatible migration/restore gates.
- Measure query and map performance before selecting feed materialization or larger-scale geospatial infrastructure.
- Validate public aggregate thresholds, publication delay, and manipulation resistance with real pilot density.
- Review Apple/Google configuration and provider-specific linking requirements when that phase begins.

These choices must not introduce mandatory signup, automatic location broadcasting, retroactive publication of ghosted activity, or weaker access control.

## Sources

Primary documentation researched for this plan. Recheck exact APIs, supported versions, provider setup, and policy requirements when implementation starts. Comparable product behaviour informs the design; Gaute's proposed durations, thresholds, and roadmap are independent product decisions.

### Identity and optional linking

- [Better Auth anonymous sessions and linking](https://better-auth.com/docs/plugins/anonymous)
- [Convex + Better Auth supported plugins](https://labs.convex.dev/better-auth/supported-plugins)
- [Convex + Better Auth Expo integration](https://labs.convex.dev/better-auth/framework-guides/expo)
- [Expo SDK 58 SecureStore and persistence limitations](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)

### Maps, location, realtime, and delivery

- [Expo SDK 58 reference](https://docs.expo.dev/versions/v58.0.0/)
- [Expo documentation index and corrections](https://docs.expo.dev/llms.txt)
- [Expo SDK 58 Location](https://docs.expo.dev/versions/v58.0.0/sdk/location/)
- [Expo SDK 58 Calendar and native event dialogs](https://docs.expo.dev/versions/v58.0.0/sdk/calendar/)
- [iCalendar identifiers, dates, text encoding, and revisions (RFC 5545)](https://datatracker.ietf.org/doc/html/rfc5545)
- [Google Calendar API authorization scopes](https://developers.google.com/workspace/calendar/api/auth)
- [Google Calendar API creation of app-managed secondary calendars](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert)
- [Apple EventKit calendar access and permission limitations](https://developer.apple.com/documentation/eventkit/accessing-the-event-store)
- [Apple iCloud authorization for supported third-party apps](https://support.apple.com/en-us/121539)
- [Apple background execution strategies](https://developer.apple.com/documentation/backgroundtasks/choosing-background-strategies-for-your-app)
- [MapLibre React Native layers](https://maplibre.org/maplibre-react-native/docs/components/layer/)
- [MapLibre heatmap specification](https://maplibre.org/maplibre-style-spec/layers/#heatmap)
- [Convex realtime](https://docs.convex.dev/realtime)
- [Convex pagination](https://docs.convex.dev/database/pagination)
- [Convex scheduled functions](https://docs.convex.dev/scheduling/scheduled-functions)
- [Expo push delivery and receipts](https://docs.expo.dev/push-notifications/sending-notifications/)

### Comparable products and social release requirements

- [Strava global heatmap and contribution visibility](https://support.strava.com/en-us/articles/15401880-what-are-the-global-heatmap-and-strava-metro)
- [Swarm check-ins, private history, and maps](https://support.foursquare.com/hc/en-us/articles/12534514074012-Swarm-check-ins)
- [Untappd social beer and location features](https://help.untappd.com/hc/en-us/articles/360034151911-What-is-Untappd)
- [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- [Google Play user-generated content policy](https://support.google.com/googleplay/android-developer/answer/9876937)
