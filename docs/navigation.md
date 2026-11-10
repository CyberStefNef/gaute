# Navigation

Expo Router owns navigation, history and deep links on native and web. Route files
live in `src/app/`; shared UI and state live outside that directory.

| Destination                       | URL                                           | Presentation                                                  |
| --------------------------------- | --------------------------------------------- | ------------------------------------------------------------- |
| Explore, Prices, Tonight, Friends | `/explore`, `/prices`, `/tonight`, `/friends` | Persistent custom tabs                                        |
| Filters                           | `/filters`                                    | Rising sheet with draft values; apply commits, close discards |
| Route planner and saved route     | `/route`, `/route?saved=…`                    | Rising sheet                                                  |
| Invite                            | `/invite`                                     | Rising sheet                                                  |
| Profile and settings              | `/account`, `/settings`                       | Stack screens                                                 |
| Venue details                     | `/venue/[id]`, optional `offer`               | Stack screen                                                  |
| Group alerts, stops map, scanner  | `/notifications`, `/queue-map`, `/scan`       | Stack screens                                                 |
| Join a shared group or route      | `/join`                                       | Stack screen                                                  |
| Games, a game's page, local play  | `/games`, `/game?game=…`, `/play?game=…`      | Stack screens                                                 |

Friends follows Tonight in the tab bar when the social feature is enabled. It owns
friend-shared check-ins, availability, destinations and the shared activity inbox.
Its header map icon opens `/social-map`; Explore has no secondary social/map-mode
button row. Account owns My places (`/social-map?mode=mine`) and Settings. Backup
and sync, data access and profile/group deletion live under Settings. Primary
Account has no fabricated selected bottom tab. Shared resource details retain
their originating section per navigation entry (for example Prices → venue stays
in Prices, Friends → map → venue stays in Friends); cold venue/event entry
uses Explore/Tonight respectively. Cold Back fallbacks follow each screen's
parent section. The Inbox has one entry, in the same header slot on every primary tab (tab actions, Inbox,
Ghost, Account). It lists the current group's activity above personal updates. Alerts
live in Notification settings (`/social-notifications`), which links to Group alerts
(`/notifications`, push settings for the current group; a push link with `groupId`
opens the group and then the Inbox).
`/manage-friends` owns invitations, mute, remove and block controls. Tonight owns private event invitations, upcoming plans, the plan calendar (a direct Calendar button in Plans) and optional calendar
sync and the existing evening/group plan. Its page offers Plan with friends (hidden once in a group), Play a game and Plan a route; the header never changes with group state. Every primary tab exposes the same Ghost
controls and durable restriction queue; switching tabs never changes sharing.
`/friends` is a persistent tab destination, including on a direct web reload.

`/` redirects to `/explore`. Tonight shows stops when a private or shared plan exists;
people and evening management live at `/group`, with ratings attached to stops. `/explore?venue=…` focuses a venue and consumes that parameter after the
catalogue loads. Join capabilities and saved-route identifiers retain their own
meaning; never put them in analytics.

Normal screens share `AppHeader`: a 61px bar with 44px controls, a readable
760px maximum width, and consistent leading/action placement. `ScreenHeader`
provides its Back variant; primary screens use the logo variant. Content uses
the same 760px outer width and 16px side padding. Context, empty states and forms
belong inside content rather than additional full-width title bars.

Friends has one activity screen and one live map of current shared check-ins and
status. Its header opens the map and Inbox; `/friend-places` redirects to that
same map. My places and private visit history remain under Account. Tonight has
one main header and scrolling group context. Group lifecycle actions live in
Group options, where Leave still opens the existing confirmation and admin
handover. Popular places is separate public discovery. Calendar displays upcoming
plans by date; optional provider integration lives at `/calendar-settings`.

Ordinary overflow actions use the shared RN Primitives dropdown. Rich editors,
confirmations and selection dialogs remain dialogs. Account, data, offline-map
and device actions use the same flat menu rows. Invite selection is a searchable,
bounded multi-select rather than an unbounded list of recipient chips. Existing
plans and the Invite sheet let members select friends and send invitations in app.
Tonight group invitations are answered in the Inbox with explicit Join
and Decline actions; Friends and Tonight show one row that opens it. Joining uses the existing group state owner and preserves
pending-edit checks. Displayed dates and numbers follow the phone locale and region independently of the app's
translation preference.

The root `_layout.tsx` owns the stack. `(tabs)/_layout.tsx` uses `Tabs` from `expo-router/js-tabs` with `tabBar={() => null}`,
so the router registers the four routes without drawing its own bar. One visible `AppPrimaryNavigation`
lives below the root stack, so the same four primary destinations remain available
on normal detail, account and settings pages. It is hidden for the focused
Filters, Route and Invite sheets. Inactive tabs retain their state and are detached
from the visible layout. The tab navigator uses history for back behavior. The root stack anchors `(tabs)`
under direct links so a native cold entry still has a screen to return to.

`BrowseProvider` sits above the stack and owns the shared query, sorting, filters,
map selection and focus. Each tab owns its page and scroll position. Opening or
closing a sheet therefore preserves the originating tab and browse state. Screen
parameters use `useLocalSearchParams`; the shared browse model observes relevant
parameters with `useGlobalSearchParams`.

Use `useAppNavigation()` for imperative UI navigation. It starts Gaute's optional
effects alongside the router call, without waiting for animation or measurement.
The hidden `TabTrigger` declarations register the tab routes. The visible primary
buttons use the adapter's `beforeTab` effect and Expo Router navigation. Use `router.setParams` for state within the current destination. Close and
back actions pop history; a cold entry without history uses the supplied fallback.
The visible selection is a projection of router entries, not a second navigation
state. Detail provenance uses the nested application stack key, and cold-entry
Back ignores the generated tab anchor in favor of the screen's parent.

`RisingSheet` supplies the same surface and animation clock to all three routed
sheets. The stack uses transparent modal presentation with no competing navigator
animation. Gaute's route presence transfers to the sheet and returns on dismissal;
animation completion never controls whether navigation can proceed. Small beer
pickers and expanded map views remain local modals within their owning screen.

`src/lib/navigation.ts` defines canonical paths and sheet classification. The hosted
server uses those definitions for app-shell deep links, including direct reloads.
Installed-app shortcuts point directly at canonical destinations.

References:

- [Expo SDK 58 Router](https://docs.expo.dev/versions/v58.0.0/sdk/router/)
- [Navigation layouts](https://docs.expo.dev/router/basics/layout/)
- [Custom tabs](https://docs.expo.dev/router/advanced/custom-tabs/)
- [Modal routes](https://docs.expo.dev/router/advanced/modals/)

A fresh install shows three one-time orientation tips on the primary tabs (`FirstRunTips`,
mounted in the root layout): the tabs, the Inbox and Ghost. Skip or Got it saves
`firstRunTipsVersion` through `readState`/`writeState`; raise `FIRST_RUN_TIPS_VERSION` in
`src/lib/first-run-tips.ts` to show updated tips again. Captures of a fresh install
show them over the tab bar.

Routine screens use concise labels, current state and actionable empty states.
Keep implementation details and repeated introductions out of page content.
Sharing audiences, expiry, permissions, pending changes and destructive
consequences stay visible at their relevant action; technical update IDs and raw
protocol phases are not normal settings content. Revised copy is translated in
English and Norwegian.

Ghost's long press, and its error state, open `/settings?section=privacy`, which lists the
privacy controls first. The Inbox badge counts unread group activity and unread friend
updates and invitations. Tonight shows a one-line state above the stops (the next stop,
or that all stops are visited).

Header actions share their glyph centerline and retain their original height.
Ghost is an icon-only 44px action, like its neighbours. State and expiry remain
in its accessible description and full Privacy settings; badges stay inside the
button. Toggling must not resize the header or shift adjacent controls. Secondary actions wrap
with consistent side padding, and routine success messages appear after their
action rather than pushing it away. See [visual audit](strava-visual-audit.md).

Friends initializes its private guest session in the background on app startup.
A new device needs no Connect to friends action. Lost credentials, pending profile
transitions and deletion retain their existing recovery fences. Initialization
never shares a status, location or visit and never chooses a public name.

Account is the single personal-name editor. Friends uses the selected profile's
name, and shared-plan creation/joining reuses it. Missing-name actions lead to
Account and preserve the original invitation and Back history. A group member's
name can be updated through Account, alongside the current Friends profile; no
separate personal-name field appears inside group controls or the join screen.
