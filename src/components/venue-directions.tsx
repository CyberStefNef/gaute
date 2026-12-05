import React, { useState } from 'react';
import { Linking, View } from 'react-native';
import Navigation from 'lucide-react-native/icons/navigation';
import { useAppTheme } from '@/lib/appearance';
import type { Venue } from '@/lib/domain';
import { useTranslation } from '@/lib/language';
import { mapsPlatform } from '@/lib/map-platform';
import { venueMapsUrl } from '@/lib/venue-maps';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function VenueDirections({ venue }: { venue: Venue }) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);

  async function openMaps() {
    setOpening(true);
    setError(false);
    try {
      await Linking.openURL(venueMapsUrl(venue, mapsPlatform()));
    } catch {
      setError(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <View className="gap-2">
      <Button
        variant="outline"
        disabled={opening}
        accessibilityLabel={t('Directions to %{v0}', { v0: venue.name })}
        onPress={() => void openMaps()}
      >
        <Navigation size={16} color={colors.foreground} />
        <Text>{t('Directions')}</Text>
      </Button>
      {error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('Could not open maps. Try again.')}
        </Text>
      )}
    </View>
  );
}
