# Navigation

Expo Router owns navigation, history and deep links on native and web. Route files
live in `src/app/`; shared UI and state live outside that directory.

| Destination                                   | URL                                                          | Presentation                                                  |
| --------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| Explore, Prices, Tonight, Activity, Community | `/explore`, `/prices`, `/tonight`, `/activity`, `/community` | Persistent custom tabs                                        |
| Filters                                       | `/filters`                                                   | Rising sheet with draft values; apply commits, close discards |
| Route planner and saved route                 | `/route`, `/route?saved=…`                                   | Rising sheet                                                  |
| Invite                                        | `/invite`                                                    | Rising sheet                                                  |
| Profile and settings                          | `/account`, `/settings`                                      | Stack screens                                                 |
| Venue details                                 | `/venue/[id]`, optional `offer`                              | Stack screen                                                  |
| Push links, stops map, scanner                | `/notifications`, `/queue-map`, `/scan`                      | Stack screens                                                 |
| Join a shared group or route                  | `/join`                                                      | Stack screen                                                  |
| Games, a game's page, local play              | `/games`, `/game?game=…`, `/play?game=…`                     | Stack screens                                                 |

The five primary destinations are Explore, Prices, Tonight, Activity and Community.
Explore is the venue map, with search and filters directly above it. It has no
secondary view selector. Prices remains a direct comparison destination.

Tonight owns the active private or group outing: stops, journey, counters,
ratings and contextual games/route planning. Future plans and the general saved
route list live in Community.

Activity owns the chronological feed of authorized friend-shared visits and
current-group route shares. Invitations, responses, reminders and acceptance
receipts belong to the Inbox. A route post opens the same saved route used by
Community; feed rendering does not publish it to a wider audience.

Community owns Friends, Routes and Events, selected with the `section` parameter.
Routes (`/community?section=routes`) lists the current group's authorized saved
routes, with creation, opening and sharing through the existing route owner. Friends
shows connections and their live availability/location, with its map and friend
management actions. Events owns upcoming private plans, invitations, creation,
calendar and optional calendar sync. `/friends` redirects to Community's Friends
view. The previous popular-place map now lives at `/popular-places`.

Venue details owns venue information, prices, directions, favourites and Add to
Tonight. Personal stops expose Check in as their arrival action, using the existing visit
journal and audience controls. Finish stop in the overflow menu moves a stop to
Visited without creating or sharing a check-in. On my way opens personal heading
status directly beside Check in. Group travel and arrival use GroupJourney,
without a second personal heading or check-in section. Stop reordering and removal use the overflow menu. Visit
history remains under My places. These controls do not add automatic public
sharing to arrivals.

Account owns My places (`/social-map?mode=mine`), profile and Settings. Backup,
sync, data access and deletion remain under Settings. The Inbox has one entry in
the same header slot on every primary tab, alongside Ghost and Account. All push
preferences live in Notification settings (`/social-notifications`); legacy
`/notifications` redirects there, while its `groupId` push links open the group
and then Inbox. Group invitations are answered there with Join and Decline.

Venue and event details retain their originating section per navigation entry.
Cold venue entry uses Explore; cold event, calendar and friend entry uses
Community. Inbox and its settings belong to Activity. Primary Account has no
selected bottom tab. Switching tabs preserves Ghost and sharing state.

`/` redirects to `/explore`. Tonight shows stops when a private or shared plan exists;
people and evening management live at `/group`, with ratings attached to stops. `/explore?venue=…` focuses a venue and consumes that parameter after the
catalogue loads. Join capabilities and saved-route identifiers retain their own
meaning; never put them in analytics.

Community uses 44px underline section controls directly below its header. Friends
keeps status, friend management and the friends map in one action row. Content
shares a 16px side edge; adjacent list rows do not add separate section gaps.

Normal screens share `AppHeader`: a 61px bar with 44px controls, a readable
760px maximum width, and consistent leading/action placement. `ScreenHeader`
provides its Back variant; primary screens use the logo variant. Content uses
the same 760px outer width and 16px side padding. Context, empty states and forms
belong inside content rather than additional full-width title bars.

Community's Friends view opens the live friends map; `/friend-places` keeps
redirecting to that map. My places and private visit history stay under Account.
Tonight group lifecycle actions live in Group options, including the existing
Leave confirmation and admin handover. Popular places remains separate public
discovery. Events exposes Calendar directly; provider integration remains at
`/calendar-settings`.

Ordinary overflow actions use the shared RN Primitives dropdown. Rich editors,
confirmations and selection dialogs remain dialogs. Account, data, offline-map
and device actions use the same flat menu rows. Invite selection is a searchable,
bounded multi-select rather than an unbounded list of recipient chips. Existing
plans and the Invite sheet let members select friends and send invitations in app.
Tonight group invitations are answered in the Inbox with explicit Join
and Decline actions; Community Events shows one row that opens it. Joining uses the existing group state owner and preserves
pending-edit checks. Displayed dates and numbers follow the phone locale and region independently of the app's
translation preference.

The root `_layout.tsx` owns the stack. `(tabs)/_layout.tsx` uses `Tabs` from `expo-router/js-tabs` with `tabBar={() => null}`,
so the router registers the five routes without drawing its own bar. One visible `AppPrimaryNavigation`
lives below the root stack, so the same five primary destinations remain available
on normal detail, account and settings pages. It is hidden for the focused
Filters, Route and Invite sheets, and while a local or group game is open. Games
use the full available width without companion padding; the companion is hidden
until play closes or the route loses focus. The game owns Back and session
controls through the SDK host-action bridge; there is no app header during play.
Native safe areas protect the game controls. Inactive tabs retain their state and are detached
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

A fresh install offers a tour on the first primary tab it opens (`AppTour`, mounted in
the root layout). Take the tour or Not now saves `appTourOfferedVersion` through
`readState`/`writeState`; raise `APP_TOUR_VERSION` in `src/lib/app-tour.ts` to offer
it again. Settings > Take the tour starts it at any time. Each step opens its tab and
dims the window around one control, registered with `useTourTarget` (only the
selected tab registers). A step whose control cannot be measured shows its card
centred. Close, Done and Android Back end the tour on the tab it started from.

Routine screens use concise labels, current state and actionable empty states.
Keep implementation details and repeated introductions out of page content.
Sharing audiences, expiry, permissions, pending changes and destructive
consequences stay visible at their relevant action; technical update IDs and raw
protocol phases are not normal settings content. Revised copy is translated in
English and Norwegian.

Ghost's long press, and its error state, open `/settings?section=privacy`, which lists the
privacy controls first. The Inbox badge counts unread group activity and unread friend
updates and invitations. Viewing the Inbox reads the updates it shows. The Inbox stays
mounted beneath screens opened from it, so it reads only while focused in a visible app. Tonight shows a one-line state above the stops (the next stop,
or that all stops are visited).

Header actions share their glyph centerline and retain their original height.
Ghost is an icon-only 44px action, like its neighbours. State and expiry remain
in its accessible description and full Privacy settings; badges stay inside the
button. Toggling must not resize the header or shift adjacent controls. Secondary actions wrap
with consistent side padding, and routine success messages appear after their
action rather than pushing it away. See [visual audit](strava-visual-audit.md).

The social provider initializes its private guest session in the background on app startup.
A new device needs no Connect to friends action. Lost credentials, pending profile
transitions and deletion retain their existing recovery fences. Initialization
never shares a status, location or visit and never chooses a public name.

Account is the single personal-name editor. Community uses the selected profile's
name, and shared-plan creation/joining reuses it. Missing-name actions lead to
Account and preserve the original invitation and Back history. A group member's
name can be updated through Account, alongside the current Friends profile; no
separate personal-name field appears inside group controls or the join screen.
