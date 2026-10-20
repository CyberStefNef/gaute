import { View } from 'react-native';
import type { Venue } from '@/lib/domain';
import { useTranslation } from '@/lib/language';
import { VENUE_ACCESS_LABELS } from '@/lib/venue-access';
import { Text } from './ui/text';

export function VenueAccessNote({ venue, details = false }: { venue: Venue; details?: boolean }) {
  const { t } = useTranslation();
  if (!venue.access) return null;
  return (
    <View className="gap-1">
      <Text className="text-sm font-medium">{t(VENUE_ACCESS_LABELS[venue.access.type])}</Text>
      {details && (
        <Text className="text-sm leading-6 text-muted-foreground">{venue.access.notes}</Text>
      )}
    </View>
  );
}
