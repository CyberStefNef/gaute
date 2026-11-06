import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { SettingsSection } from './settings-section';
import { SettingToggle } from './setting-toggle';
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
    <SettingsSection title={t('Venue access')}>
      {/* A switch, like every other on/off setting. */}
      <SettingToggle
        label={t('Show restricted venues')}
        checked={showRestrictedVenues}
        onPress={() => setShowRestrictedVenues(!showRestrictedVenues)}
      />
      <Text className="text-sm text-muted-foreground">
        {t('Student venues, members’ clubs and private events.')}
      </Text>
      {!!venueVisibilityError && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(venueVisibilityError)}
        </Text>
      )}
    </SettingsSection>
  );
}
