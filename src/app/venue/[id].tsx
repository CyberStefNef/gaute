import React, { useState } from 'react';
import { ScrollView, View, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Navigation, MapPin, ExternalLink, Plus, Check, ChevronDown, ChevronUp } from 'lucide-react-native';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { useStore } from '@/lib/store';
import { money, perHalf, cheapest, authoritativeOffers, eligible } from '@/lib/domain';
import { conditionLabel } from '@/lib/copy';

function publicSnapshot(value?: string) {
  try { const url = new URL(value || ''); return /^https?:$/.test(url.protocol) && !url.hostname.endsWith('.ts.net') ? value : undefined; }
  catch { return undefined; }
}

export default function VenueDetail() {
  const { id, offer: offerId } = useLocalSearchParams<{ id: string; offer?: string }>();
  const { catalogue, add, plan, readonly } = useStore();
  const venue = catalogue.venues.find(v => v.id === id);
  const [added, setAdded] = useState(false), [sourceDetails, setSourceDetails] = useState(false);
  if (!venue) return <SafeAreaView className="flex-1 bg-background p-5"><Button variant="ghost" onPress={() => router.back()}><Text>Back</Text></Button><Text className="mt-8">Venue unavailable.</Text></SafeAreaView>;

  const now = new Date();
  const offer = authoritativeOffers(venue).find(o => o.id === offerId) ?? cheapest(venue, now) ?? [...authoritativeOffers(venue)].sort((a, b) => perHalf(a) - perHalf(b) || a.price - b.price)[0];
  const appliesNow = !!offer && eligible(offer, now);
  const condition = offer ? conditionLabel(offer.condition) : '';
  const hasLocation = venue.latitude !== null && venue.longitude !== null;
  const destination = venue.address || `${venue.latitude},${venue.longitude}`;
  const evidenceUrl = publicSnapshot(venue.evidenceUrl);

  return <SafeAreaView className="flex-1 bg-background">
    <View className="px-4 py-2"><Button variant="ghost" size="icon" accessibilityLabel="Back to bars" onPress={() => router.back()}><ArrowLeft size={23} color="#6A0DAD" /></Button></View>
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 12 }}>
      <Text className="text-3xl font-bold tracking-tight">{venue.name}</Text>
      {!!venue.address && <Text className="mt-2 text-muted-foreground">{venue.address}</Text>}
      {!!venue.notices?.length && <View className="mt-4 gap-3 rounded-xl border border-border bg-accent p-4">{venue.notices.map(notice => <View key={notice.source}><Text className="text-sm">{notice.text}</Text><Button variant="link" className="mt-1 self-start" onPress={() => void Linking.openURL(notice.source)}><Text>Check source</Text><ExternalLink size={14} color="#6A0DAD" /></Button></View>)}</View>}
      <View className="mb-6 mt-4 flex-row flex-wrap gap-2">
        {hasLocation && <Button variant="outline" accessibilityLabel={'Show ' + venue.name + ' on map'} onPress={() => router.push({ pathname: '/', params: { venue: venue.id, view: 'map' } })}><MapPin size={16} color="#6A0DAD" /><Text>Show on map</Text></Button>}
        {(!!venue.address || hasLocation) && <Button variant="outline" accessibilityLabel={'Walking directions to ' + venue.name} onPress={() => void Linking.openURL('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(destination) + '&travelmode=walking')}><Navigation size={16} color="#6A0DAD" /><Text>Directions</Text></Button>}
      </View>
      <View className="mb-5 rounded-2xl border border-border bg-card p-5">
        <Text className="text-lg font-bold">Opening hours</Text>
        <Text className="mt-2 text-sm leading-6">{venue.openingHours?.text || 'Opening hours not confirmed.'}</Text>
        {!!venue.openingHours && <>
          <Text className="mt-3 text-xs text-muted-foreground">{venue.openingHours.sourceKind === 'official' ? 'Published by the venue' : venue.openingHours.sourceKind === 'osm' ? 'OpenStreetMap listing · not confirmed by the venue' : 'Business listing · not confirmed by the venue'} · checked {new Date(venue.openingHours.checkedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
          {!!venue.openingHours.notes && <Text className="mt-2 text-xs text-muted-foreground">{venue.openingHours.notes}</Text>}
          <Button variant="link" className="mt-2 self-start" accessibilityLabel={'Opening hours source for ' + venue.name} onPress={() => void Linking.openURL(venue.openingHours!.source)}><Text>Hours source</Text><ExternalLink size={15} color="#6A0DAD" /></Button>
        </>}
      </View>
      {offer ? <View className="mb-4 rounded-2xl border border-border bg-card p-5">
        <View className="flex-row items-start justify-between gap-3"><Text className="flex-1 text-lg font-bold">{offer.beer}</Text><View className="items-end"><Text className="text-3xl font-bold">{money(perHalf(offer))}<Text className="text-sm font-normal"> kr</Text></Text><Text className="text-xs text-muted-foreground">per 0.5 L</Text></View></View>
        <Text className="mt-4 font-medium">{offer.ml === 500 ? '0.5 L' : `${money(offer.price)} kr · ${offer.ml / 1000} L`}</Text>
        {!!condition && <Text className="mt-2 text-sm text-muted-foreground">{condition}</Text>}
        {!appliesNow && <Text className="mt-2 text-sm text-muted-foreground">This offer does not apply right now.</Text>}
        {!readonly&&<Button className="mt-4" onPress={() => { add(venue, offer); setAdded(true); }}><Plus size={16} color="white" /><Text>Add to tonight</Text></Button>}
      </View> : <Text className="mb-5 text-muted-foreground">No price available.</Text>}
      {added && !readonly && <View className="mb-5 flex-row items-center gap-2 rounded-xl bg-accent p-3"><Check size={16} color="#6A0DAD" /><Text className="text-sm">{plan.filter(p => p.venueId === venue.id).length} in tonight’s list</Text></View>}
      <Button variant="ghost" className="mt-2 self-start" accessibilityState={{ expanded: sourceDetails }} onPress={() => setSourceDetails(!sourceDetails)}><Text>Source details</Text>{sourceDetails ? <ChevronUp size={16} color="#6A0DAD" /> : <ChevronDown size={16} color="#6A0DAD" />}</Button>
      {sourceDetails && <View className="mt-2 gap-3">
        {!!venue.website && <Button variant="outline" onPress={() => void Linking.openURL(venue.website!)}><Text>Venue website</Text><ExternalLink size={15} color="#6A0DAD" /></Button>}
        {!!offer && <Text className="text-xs text-muted-foreground">Price dated {new Date(offer.checkedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</Text>}
        {!!offer?.source && <Button variant="outline" accessibilityLabel={'Open price source for ' + venue.name} onPress={() => void Linking.openURL(offer.source)}><Text>Price source</Text><ExternalLink size={15} color="#6A0DAD" /></Button>}
        {!!venue.menuUrl && venue.menuUrl !== offer?.source && <Button variant="outline" onPress={() => void Linking.openURL(venue.menuUrl!)}><Text>Venue menu</Text><ExternalLink size={15} color="#6A0DAD" /></Button>}
        {!!evidenceUrl && <Button variant="outline" onPress={() => void Linking.openURL(evidenceUrl)}><Text>Dated menu snapshot</Text><ExternalLink size={15} color="#6A0DAD" /></Button>}
        {!!venue.discoveryWebsite && venue.discoveryWebsite !== venue.menuUrl && venue.discoveryWebsite !== offer?.source && <Button variant="outline" onPress={() => void Linking.openURL(venue.discoveryWebsite!)}><Text>Website</Text><ExternalLink size={15} color="#6A0DAD" /></Button>}
        {!!venue.discoveryUrl && <Button variant="link" onPress={() => void Linking.openURL(venue.discoveryUrl!)}><Text>OpenStreetMap · ODbL</Text></Button>}
      </View>}
    </ScrollView>
  </SafeAreaView>;
}
