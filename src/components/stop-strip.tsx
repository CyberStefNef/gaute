import { View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { cn } from '@/lib/utils';
import { Text } from './ui/text';
import { stripSlots, type StripStop } from '@/lib/evening-stats';

/**
 * A schematic line of an evening's bars with no basemap or exact positions.
 * `current` rings the stop in progress; later stops are drawn as planned.
 */
export function StopStrip({
  stops,
  current,
  className,
}: {
  stops: StripStop[];
  current?: number;
  className?: string;
}) {
  const { t, number } = useTranslation();
  if (!stops.length) return null;
  const slots = stripSlots(stops);
  const names = stops.map((stop) => stop.name).join(', ');
  const label =
    current === undefined || !stops[current]
      ? t('Route: %{v0}', { v0: names })
      : t('Route: %{v0}; current stop %{v1}', { v0: names, v1: stops[current].name });
  return (
    <View accessible accessibilityLabel={label} className={cn('gap-1', className)}>
      <View className="flex-row items-center">
        {slots.map((slot, position) => {
          const planned = slot.kind === 'stop' && current !== undefined && slot.index > current;
          return (
            <View key={position} className="flex-1 basis-0 flex-row items-center">
              {position > 0 ? (
                <View
                  className={cn(
                    'h-0.5 flex-1',
                    planned || slot.kind === 'more' ? 'bg-border' : 'bg-primary',
                  )}
                />
              ) : (
                <View className="flex-1" />
              )}
              {slot.kind === 'more' ? (
                <View className="h-2 w-2 rounded-full bg-border" />
              ) : slot.index === current ? (
                <View className="h-4 w-4 items-center justify-center rounded-full border-2 border-primary">
                  <View className="h-2 w-2 rounded-full bg-primary" />
                </View>
              ) : (
                <View
                  className={cn(
                    'h-3 w-3 rounded-full',
                    planned ? 'border-2 border-border bg-background' : 'bg-primary',
                  )}
                />
              )}
              {position < slots.length - 1 ? (
                <View
                  className={cn(
                    'h-0.5 flex-1',
                    planned || slots[position + 1].kind === 'more' ? 'bg-border' : 'bg-primary',
                  )}
                />
              ) : (
                <View className="flex-1" />
              )}
            </View>
          );
        })}
      </View>
      {/* Equal columns under the dots; one line each, so long names end in an ellipsis. */}
      <View className="flex-row">
        {slots.map((slot, position) => (
          <Text
            key={position}
            numberOfLines={1}
            className="min-w-0 flex-1 basis-0 px-1 text-center text-xs text-muted-foreground"
          >
            {slot.kind === 'more' ? '+' + number(slot.count) : slot.stop.name}
          </Text>
        ))}
      </View>
    </View>
  );
}
