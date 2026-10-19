# Navigation

Expo Router owns navigation, history and deep links on native and web. Route files
live in `src/app/`; shared UI and state live outside that directory.

| Destination                       | URL                                     | Presentation                                                  |
| --------------------------------- | --------------------------------------- | ------------------------------------------------------------- |
| Explore, Prices, Tonight          | `/explore`, `/prices`, `/tonight`       | Persistent custom tabs                                        |
| Filters                           | `/filters`                              | Rising sheet with draft values; apply commits, close discards |
| Route planner and saved route     | `/route`, `/route?saved=…`              | Rising sheet                                                  |
| Invite                            | `/invite`                               | Rising sheet                                                  |
| Profile and settings              | `/account`, `/settings`                 | Stack screens                                                 |
| Venue details                     | `/venue/[id]`, optional `offer`         | Stack screen                                                  |
| Notifications, queue map, scanner | `/notifications`, `/queue-map`, `/scan` | Stack screens                                                 |
| Join a shared group or route      | `/join`                                 | Stack screen                                                  |

`/` redirects to `/explore`. Tonight's `section=plan|people|ratings` selects its
section. `/explore?venue=…` focuses a venue and consumes that parameter after the
catalogue loads. Join capabilities and saved-route identifiers retain their own
meaning; never put them in analytics.

The root `_layout.tsx` owns the stack. `(tabs)/_layout.tsx` uses the documented
`Tabs`, `TabSlot`, `TabList` and `TabTrigger` components from `expo-router/ui`.
Inactive tabs retain their state and are detached from the visible layout. The
tab navigator uses history for back behavior. The root stack anchors `(tabs)`
under direct links so a native cold entry still has a screen to return to.

`BrowseProvider` sits above the stack and owns the shared query, sorting, filters,
map selection and focus. Each tab owns its page and scroll position. Opening or
closing a sheet therefore preserves the originating tab and browse state. Screen
parameters use `useLocalSearchParams`; the shared browse model observes relevant
parameters with `useGlobalSearchParams`.

Use `useAppNavigation()` for imperative UI navigation. It starts Gaute's optional
effects alongside the router call, without waiting for animation or measurement.
The custom tab buttons use the router's `TabTrigger` and the adapter's `beforeTab`
effect. Use `router.setParams` for state within the current destination. Close and
back actions pop history; a cold entry without history uses the supplied fallback.
Do not add a separate tab selection or modal visibility state for these routes.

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
