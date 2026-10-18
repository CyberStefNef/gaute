# Tonight queue reordering

Reviewed 17 October 2026 against Expo 57, React Native 0.86.3, Reanimated 4.5.1 and Worklets 0.10.1.

Selected [react-native-sortables 1.10.1](https://github.com/MatiPl01/react-native-sortables). Its current releases explicitly support this Reanimated/Worklets combination, web gestures, variable-height items and scrolling an enclosing animated ScrollView. The implementation uses a single-column grid, so the existing cards and scroll container remain intact.

Alternatives reviewed:

- [react-native-draggable-flatlist](https://github.com/computerjazz/react-native-draggable-flatlist): an established option for a virtualized FlatList. Tonight already has a ScrollView with a header, pending bars, a collapsible visited section and other content, making the Sortables integration a closer fit.
- [react-native-reanimated-dnd](https://github.com/entropyconquers/react-native-reanimated-dnd): a broader drag/drop toolkit; its documented Expo example targets an older SDK. The extra drop-zone abstractions are unnecessary for this queue.

Hold a bar title for 350 ms, then drag. Other cards animate into position and the outer page scrolls at its edges. Checkbox, counter and management controls remain outside the drag handle. Tap the title for details; keyboard and screen-reader users retain the move-earlier/later buttons under Manage. View-only groups cannot reorder. Pending and visited bars reorder within their own sections.

Drops resolve a venue ID and following-bar anchor against the latest plan. They retain concurrent beer counts, additions and legacy duplicate entries. Missing anchors or a changed visited state cancel the edit. Shared groups persist rank patches in the existing offline outbox and synchronize through the existing protocol.

Gesture Handler is pinned to the Expo 57 recommendation (~2.32.0). Sortable detectors remount on navigation focus to avoid its documented iOS screen reattachment issue. Verify that behavior on an iOS device when building the release.

## Native release requirement

Gesture Handler adds native code. Source configuration now uses `gaute-native-3`; the deployed `gaute-native-2` app requires a new native build to receive this feature. Do not publish these bundles to runtime 2. Web deployment is independent. Android and iOS JavaScript/Hermes export checks do not constitute a device gesture test.

[Sortables documentation](https://react-native-sortables-docs.vercel.app/getting-started) · [Expo 57 Gesture Handler](https://docs.expo.dev/versions/v57.0.0/sdk/gesture-handler/)
