import React from 'react';
import { View, Pressable } from 'react-native';
import { router } from 'expo-router';
import { Plus, Check, ArrowUpRight } from 'lucide-react-native';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { useStore } from '@/lib/store';
import { conditionLabel } from '@/lib/copy';
import { money, perHalf, type Venue, type Offer } from '@/lib/domain';

export function VenueCard({ venue, offer, compact = false, distance }: { venue: Venue; offer: Offer; compact?: boolean; distance?: number }) {
  const { add, plan, readonly } = useStore();
  const count = plan.filter(p => p.venueId === venue.id).length;
  const open = () => router.push({ pathname: '/venue/[id]', params: { id: venue.id, offer: offer.id } });
  const condition = conditionLabel(offer.condition);

  return <Pressable accessible={false} testID={'venue-card-' + venue.id} onPress={open} className="rounded-2xl border border-border bg-card p-4">
    <Pressable accessibilityRole="button" accessibilityLabel={'Details for ' + venue.name} onPress={event => { event.stopPropagation(); open(); }} className="flex-row items-start gap-3">
      <View className="flex-1">
        <View className="flex-row items-start gap-1"><Text numberOfLines={2} className="flex-1 text-lg font-bold leading-6">{venue.name}</Text><ArrowUpRight size={15} color="#75647D" /></View>
        <Text numberOfLines={1} className="mt-1 text-sm text-muted-foreground">{offer.beer}</Text>
        {distance !== undefined && <Text className="mt-1 text-xs text-muted-foreground">{distance < 1 ? Math.round(distance * 1000) + ' m' : distance.toFixed(1) + ' km'}</Text>}
      </View>
      <View className="items-end"><Text className="text-3xl font-bold tracking-tight">{money(perHalf(offer))}<Text className="text-sm font-normal"> kr</Text></Text><Text className="text-xs text-muted-foreground">per 0.5 L</Text></View>
    </Pressable>
    <View className="mt-3 flex-row items-center justify-between gap-3">
      <View className="flex-1"><Text className="text-xs text-muted-foreground">{offer.ml === 500 ? '0.5 L' : `${money(offer.price)} kr · ${offer.ml / 1000} L`}</Text>{!!condition && <Text numberOfLines={compact ? 1 : 2} className="mt-1 text-xs text-muted-foreground">{condition}</Text>}</View>
      {!readonly&&<Button size="sm" accessibilityLabel={'Add ' + offer.beer + ' at ' + venue.name + ' to tonight'} onPress={event => { event.stopPropagation(); add(venue, offer); }}><Plus size={15} color="white" /><Text>Tonight{count ? ' · ' + count : ''}</Text>{count > 0 && <Check size={12} color="#FFD700" />}</Button>}
    </View>
  </Pressable>;
}
