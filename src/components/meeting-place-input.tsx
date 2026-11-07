import { useCatalogueData } from '@/lib/catalogue-provider';
import { useState } from 'react';
import { View } from 'react-native';
import MapPin from 'lucide-react-native/icons/map-pin';
import { useStore } from '@/lib/store';
import { useTranslation } from '@/lib/language';
import { meetingPlaceMatches } from '@/lib/meeting-place';
import { cityForVenue } from '@/lib/cities';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Icon } from './ui/icon';

export function MeetingPlaceInput({
  value,
  venueId,
  onChange,
  disabled = false,
}: {
  value: string;
  venueId?: string;
  onChange: (place: string, venueId?: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const catalogue = useCatalogueData();
  const showRestrictedVenues = useStore((state) => state.showRestrictedVenues);
  const [searching, setSearching] = useState(false);
  const matches = searching
    ? meetingPlaceMatches(catalogue.venues, value, showRestrictedVenues)
    : [];
  return (
    <View className="gap-1">
      <Input
        accessibilityLabel={t('Meeting place')}
        placeholder={t('Type a place or search bars')}
        value={value}
        maxLength={200}
        editable={!disabled}
        onFocus={() => {
          if (!venueId) setSearching(true);
        }}
        onChangeText={(text) => {
          setSearching(true);
          onChange(text);
        }}
      />
      {matches.map((venue) => (
        <Button
          key={venue.id}
          variant="ghost"
          disabled={disabled}
          className="justify-start gap-3 px-3 py-2"
          accessibilityLabel={t('Choose %{v0}, %{v1}', {
            v0: venue.name,
            v1: cityForVenue(venue).name,
          })}
          onPress={() => {
            onChange(venue.name, venue.id);
            setSearching(false);
          }}
        >
          <Icon as={MapPin} size={18} />
          <View className="min-w-0 flex-1">
            <Text className="text-left">{venue.name}</Text>
            <Text className="text-muted-foreground text-left text-xs">
              {venue.address} · {cityForVenue(venue).name}
            </Text>
          </View>
        </Button>
      ))}
    </View>
  );
}
