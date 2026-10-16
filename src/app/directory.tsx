import React, { useMemo, useState } from 'react';
import { View, FlatList, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { ArrowLeft, ArrowUpRight } from 'lucide-react-native';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useStore } from '@/lib/store';
import { cheapest, money, perHalf } from '@/lib/domain';

export default function Directory() {
  const { catalogue } = useStore();
  const [query, setQuery] = useState('');
  const venues = useMemo(() => catalogue.venues.filter(v => `${v.name} ${v.address}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name)), [catalogue, query]);
  return <SafeAreaView className="flex-1 bg-background">
    <View className="px-5 pb-4">
      <Button variant="ghost" size="icon" accessibilityLabel="Back from directory" onPress={() => router.back()}><ArrowLeft size={23} color="#6A0DAD" /></Button>
      <Text className="mt-3 text-3xl font-bold">Venues</Text><Text className="mt-2 text-sm text-muted-foreground">{catalogue.venues.length} venues</Text>
      <Input className="mt-4" accessibilityLabel="Search venue directory" placeholder="Find a venue or street" value={query} onChangeText={setQuery} />
    </View>
    <FlatList data={venues} keyExtractor={v => v.id} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }} renderItem={({ item: venue }) => {
      const offer = cheapest(venue, new Date());
      return <Pressable accessibilityRole="button" accessibilityLabel={'Details for ' + venue.name} onPress={() => router.push({ pathname: '/venue/[id]', params: { id: venue.id } })} className="mb-3 flex-row items-center gap-3 rounded-xl border border-border bg-card p-4">
        <View className="flex-1"><Text className="font-bold">{venue.name}</Text>{!!venue.address && <Text className="mt-1 text-xs text-muted-foreground">{venue.address}</Text>}</View>
        {offer ? <View className="items-end"><Text className="font-bold">{money(perHalf(offer))} kr</Text><Text className="mt-1 text-xs text-muted-foreground">per 0.5 L</Text></View> : <Text className="text-xs text-muted-foreground">See details</Text>}
        <ArrowUpRight size={17} color="#75647D" />
      </Pressable>;
    }} ListEmptyComponent={<Text className="py-8 text-center">No matching venues.</Text>} />
  </SafeAreaView>;
}
