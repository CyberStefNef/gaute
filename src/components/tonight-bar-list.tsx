import { useShallow } from 'zustand/react/shallow';
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import Animated, { type AnimatedRef } from 'react-native-reanimated';
import Sortable, {
  type SortableGridDragEndParams,
  type SortableGridRenderItemInfo,
} from 'react-native-sortables';
import { useStore } from '@/lib/store';
import { beerCount, PERSONAL_COUNTER, type PlannedBar } from '@/lib/tonight';
import { TonightBar } from './tonight-bar';
import { useActiveVisits } from './visit-check-in';

const keyExtractor = (entry: PlannedBar) => entry.bar.venueId;

export function TonightBarList({
  entries,
  scrollableRef,
}: {
  entries: PlannedBar[];
  scrollableRef: AnimatedRef<Animated.ScrollView>;
}) {
  const { readonly, reorderBar } = useStore(
    useShallow((state) => ({ readonly: state.readonly, reorderBar: state.reorderBar })),
  );
  const [focused, setFocused] = useState(true);
  // You are at a stop once you check in or count a beer there. The first
  // upcoming stop you are not at is next; it leads only while you are nowhere.
  const visits = useActiveVisits();
  const here = (entry: PlannedBar) =>
    !entry.done &&
    (visits.some((row) => row.venueId === entry.bar.venueId) ||
      beerCount(entry.entries, PERSONAL_COUNTER) > 0);
  const nextId = entries.find((entry) => !entry.done && !here(entry))?.bar.venueId;
  const nextRole: 'lead' | 'quiet' = entries.some(here) ? 'quiet' : 'lead';
  const next = (entry: PlannedBar) => (entry.bar.venueId === nextId ? nextRole : undefined);
  // Recreate gesture detectors after a native screen is detached. RNGH 2 can
  // otherwise lose its recognizers when returning from a venue detail screen.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const renderItem = useCallback(
    ({ item, index }: SortableGridRenderItemInfo<PlannedBar>) => (
      <TonightBar
        entry={item}
        first={index === 0}
        last={index === entries.length - 1}
        next={item.bar.venueId === nextId ? nextRole : undefined}
        draggable
      />
    ),
    [entries.length, nextId, nextRole],
  );
  const onDragEnd = ({ key, fromIndex, toIndex, data }: SortableGridDragEndParams<PlannedBar>) => {
    if (fromIndex === toIndex) return;
    const entry = data.find((item) => item.bar.venueId === key);
    if (entry) reorderBar(key, data[toIndex + 1]?.bar.venueId, entry.done);
  };
  if (readonly || !focused || entries.length < 2) {
    return entries.map((entry, index) => (
      <TonightBar
        key={entry.bar.venueId}
        entry={entry}
        first={index === 0}
        last={index === entries.length - 1}
        next={next(entry)}
      />
    ));
  }
  return (
    <Sortable.Grid
      columns={1}
      customHandle
      data={entries}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      onDragEnd={onDragEnd}
      scrollableRef={scrollableRef}
      dragActivationDelay={350}
      activeItemScale={1.02}
    />
  );
}
