import type { Ref } from 'react';
import { View, type ViewInstance } from 'react-native';
import { CARD_COLORS, CARD_SIZE, type EveningCard as Card } from '@/lib/evening-share';
import { Text } from './ui/text';

/**
 * The picture a person shares of their own finished evening. It uses fixed
 * brand colours so the image looks the same wherever it is posted. The web
 * share draws the same layout on a canvas (`share-evening-image.web.ts`).
 */
export function EveningCardView({ card, ref }: { card: Card; ref?: Ref<ViewInstance> }) {
  const c = CARD_COLORS;
  return (
    <View
      ref={ref}
      collapsable={false}
      accessible
      accessibilityLabel={[card.heading, card.date, ...card.stops].join(', ')}
      style={{ width: CARD_SIZE.width, height: CARD_SIZE.height, backgroundColor: c.background }}
      className="gap-4 rounded-2xl p-5"
    >
      <View className="flex-row items-center justify-between">
        <Text style={{ color: c.accent }} className="text-lg font-bold">
          Gaute
        </Text>
        <Text style={{ color: c.muted }} className="text-xs">
          {card.date}
        </Text>
      </View>
      <Text style={{ color: c.foreground }} className="text-2xl font-bold" numberOfLines={2}>
        {card.heading}
      </Text>
      {card.record ? (
        <View style={{ backgroundColor: c.accent }} className="self-start rounded-full px-3 py-1">
          <Text style={{ color: c.accentForeground }} className="text-xs font-semibold">
            ★ {card.record}
          </Text>
        </View>
      ) : null}
      <View className="flex-1">
        {card.stops.map((name, index) => (
          <View key={index} className="flex-row gap-3">
            <View className="w-3 items-center">
              <View
                style={{ backgroundColor: c.foreground }}
                className="mt-1.5 h-3 w-3 rounded-full"
              />
              {index < card.stops.length - 1 || card.more ? (
                <View style={{ backgroundColor: c.muted }} className="w-0.5 flex-1" />
              ) : null}
            </View>
            <Text
              style={{ color: c.foreground }}
              className="min-w-0 flex-1 pb-3 text-sm font-semibold"
              numberOfLines={1}
            >
              {name}
            </Text>
          </View>
        ))}
        {card.more ? (
          <Text style={{ color: c.muted }} className="pl-6 text-sm">
            +{card.more}
          </Text>
        ) : null}
      </View>
      <View className="flex-row gap-3">
        {card.stats.map((stat) => (
          <View key={stat.label} className="min-w-0 flex-1">
            <Text style={{ color: c.foreground }} className="text-lg font-bold" numberOfLines={1}>
              {stat.value}
            </Text>
            <Text style={{ color: c.muted }} className="text-xs" numberOfLines={1}>
              {stat.label}
            </Text>
          </View>
        ))}
      </View>
      <Text style={{ color: c.muted }} className="text-xs">
        {card.footer}
      </Text>
    </View>
  );
}
