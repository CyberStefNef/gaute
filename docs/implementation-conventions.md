# Implementation conventions

Before implementing a feature, read a similar screen, its imports and relevant
tests. Search the files below for reusable components and actions. Extend a
shared component when its behavior should change for all callers; compose a feature
component when the behavior belongs to one feature.

Where an existing screen differs from these conventions, follow the conventions
for new work. Direct-router exceptions are the `/` redirect in
`src/app/index.tsx` and `src/components/identity-transition-guard.tsx`, which
renders outside `GauteProvider`. Everything else uses `useAppNavigation()`.

## UI

| Need                           | Reuse                                                                                                                                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Controls and typography        | `src/components/ui/`. Use its `Button`, `Text`, `Input` and selection controls, including their existing variants.                                                                        |
| Overflow menus                 | `src/components/ui/dropdown-menu.tsx`. Keep its portal, safe-area and accessibility handling.                                                                                             |
| Settings rows                  | `src/components/ui/menu-list.tsx`, `src/components/settings-section.tsx` and `src/components/setting-toggle.tsx`.                                                                         |
| Field and empty-state messages | `FieldStatus` in `src/components/ui/field-status.tsx`; `EmptyNote` and `EmptyState` in `src/components/screen.tsx`.                                                                       |
| Screen layout                  | `Screen`, `ScreenHeader` and `ScreenScroll` in `src/components/screen.tsx`; `AppHeader` in `src/components/app-header.tsx`. These include companion and keyboard integration.             |
| Navigation and sheets          | Follow [navigation](navigation.md) for `useAppNavigation()`, `RisingSheet`, tabs, local modals and dismissal.                                                                             |
| Toasts                         | Import `toast` from `@/components/ui/sonner`. Reuse the `Toaster` already mounted in `src/app/_layout.tsx`.                                                                               |
| Dialogs and local modals       | React Native `Modal` with `ModalSafeAreaProvider` inside from `src/components/ui/safe-area.tsx`, as in `src/components/plan-options.tsx`. The provider handles the native/web difference. |
| Venue lists                    | Follow the FlashList implementation in `src/components/browse-screen.tsx` and recycling behavior in `src/components/venue-card.tsx`.                                                      |
| Icons                          | Import from `lucide-react-native/icons/<name>`. Use `src/components/ui/icon.tsx` for class-based styling. `.oxlintrc.json` restricts root icon imports.                                   |

Gaute, the companion, walks only on the page floor and never covers content. He
hides while scroll content or a fixed footer is under him and appears again on the
empty end of a page. A screen with its own scroll view (not `ScreenScroll`) passes
`useCompanionScroll`'s `onContentSizeChange` and `extent` and keeps `contentStyle`'s
bottom padding, as Tonight and Prices do.

Import application controls through these wrappers instead of directly from their
underlying libraries. For a missing control, compose the existing controls first.
If a new control needs an installed RN Primitives package, keep that integration in
`src/components/ui/` and follow the wrapper pattern in `dropdown-menu.tsx`.
Adding a dependency or a parallel UI component system follows the approval rule in
[AGENTS.md](../AGENTS.md).

Use Uniwind classes and semantic tokens from `global.css`, and `cn()` from
`src/lib/utils.ts` to merge classes. For color-valued props, use `useAppTheme()`
from `src/lib/appearance.tsx`. Shared native color values live in `src/lib/theme.ts`;
keep them aligned with the CSS tokens when changing the palette.

Keep touch target sizes, accessible labels and states, focus, keyboard handling,
safe areas and dismissal behavior when extending a control. Where a library's
default behavior differs from the existing callers, match the callers. Use
Reanimated and Gesture Handler for animations and gestures, following an existing
caller; navigation must not wait for animation completion.

Use `t()` from `useTranslation()` in `src/lib/language.tsx` for user-facing copy.
English source text is the key; add its Norwegian Bokmål value to
`src/locales/messages.json`. Native permission strings live in `native-en.json`
and `native-nb.json`. Format dates with the hook's regional `locale` and numbers
with its `number()`. Use `useCurrency()` from `src/lib/currency-context.tsx` for
the selected currency's price formatting.

## Vocabulary

Use one word per concept in English and Norwegian Bokmål, in headings, buttons,
accessibility labels and errors.

| Concept                           | English                       | Norwegian Bokmål       | Do not use                         |
| --------------------------------- | ----------------------------- | ---------------------- | ---------------------------------- |
| Shared group night                | Evening, group                | Kveld, gruppe          | Queue, shared plan (for the night) |
| A dated private event             | Plan                          | Plan                   | Event (in UI copy)                 |
| The community planning collection | Events                        | Planer                 | Mixing its label with Tonight      |
| Published social updates          | Activity                      | Aktivitet              | A second Inbox                     |
| People and planning               | Community                     | Fellesskap             | A second Tonight                   |
| The list of bars for tonight      | Stops                         | Stopp                  | Queue                              |
| Incoming updates and invitations  | Inbox                         | Innboks                | Notifications, Group activity page |
| Push settings                     | Notification settings, alerts | Varslingsinnstillinger | Friends notification settings      |
| Any map                           | Map, with what it shows first | Kart                   | Unqualified "map" for a route      |

Give two different destinations different labels. Keep an action's name the same
in its button, confirmation and result.

## State and services

Paths in this table are relative to `src/lib/` unless they start with another directory.

| Concern                     | Reuse                                                                                                                                                                                                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan and browse state       | `useStore()` in `store.tsx` and `useBrowse()` in `browse-context.tsx`. Their Zustand stores are `app-state.ts` and `browse-state.ts`. Keep uncommitted form drafts in the owning feature.                                                                                     |
| Catalogue requests          | `catalogue-provider.tsx` and `catalogue-query.ts`, using the TanStack Query client in `query-provider.tsx`. Reuse the existing query keys and offline cache.                                                                                                                  |
| Social sessions and queries | `useSocial()` and `useSocialQuery()` in `social-context.tsx`. Reuse its authenticated client.                                                                                                                                                                                 |
| Persistent state            | `readState()` and `writeState()` from `@/lib/storage` (`storage.ts`, `storage.web.ts`). The native implementation routes credential keys to SecureStore; web uses browser storage. For identity, private edits or sync changes, first read [identity sync](identity-sync.md). |
| Server validation           | Extend the relevant Valibot schema in `convex/validation.ts` or the feature's schema module. Keep Convex argument validators and server authorization checks.                                                                                                                 |
| Backend work                | Extend Convex functions in `convex/` for shared state and Hono in `server/hosted/` for hosted HTTP behavior.                                                                                                                                                                  |
| Map loading                 | Follow [map startup](map-startup.md) and the existing native/web map implementations.                                                                                                                                                                                         |
| Clipboard and sharing       | `clipboard.ts` and `link-actions.ts`.                                                                                                                                                                                                                                         |
| Location and notifications  | `location.ts` and `notifications.ts` with their `.web.ts` counterparts.                                                                                                                                                                                                       |

Reuse the clients and providers mounted in `src/app/_layout.tsx`. Route feature
changes through their existing actions so offline queues, identity transitions and
privacy checks still run. Keep browser APIs in `.web.*` implementations and import
the shared module path so native resolves its own implementation.
