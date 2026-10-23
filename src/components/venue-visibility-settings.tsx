import { useShallow } from 'zustand/react/shallow';
import { View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { Card } from './ui/card';
import { Checkbox } from './ui/checkbox';
import { Label } from './ui/label';
import { Text } from './ui/text';

export function VenueVisibilitySettings() {
  const { t } = useTranslation();
  const { showRestrictedVenues, setShowRestrictedVenues, venueVisibilityError } = useStore(
    useShallow((state) => ({
      showRestrictedVenues: state.showRestrictedVenues,
      setShowRestrictedVenues: state.setShowRestrictedVenues,
      venueVisibilityError: state.venueVisibilityError,
    })),
  );
  return (
    <Card className="mt-5 gap-3 p-5">
      <Text className="text-lg font-bold">{t('Venue access')}</Text>
      <View className="flex-row items-center gap-1">
        <Checkbox
          nativeID="show-restricted-venues"
          accessibilityLabel={t('Show restricted venues')}
          checked={showRestrictedVenues}
          onCheckedChange={setShowRestrictedVenues}
        />
        <Label
          htmlFor="show-restricted-venues"
          className="flex-1"
          onPress={() => setShowRestrictedVenues(!showRestrictedVenues)}
        >
          {t('Show restricted venues')}
        </Label>
      </View>
      <Text className="text-sm text-muted-foreground">
        {t(
          'Include student venues, members’ clubs, private bookings and event-only places. Check each place’s entry requirements before visiting.',
        )}
      </Text>
      {!!venueVisibilityError && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(venueVisibilityError)}
        </Text>
      )}
    </Card>
  );
}
