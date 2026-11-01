import { View } from 'react-native';
import { useCurrency } from '@/lib/currency-context';
import { SUPPORTED_CURRENCIES } from '@/lib/currency';
import { useTranslation } from '@/lib/language';
import { SettingsSection } from './settings-section';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';

export function CurrencySettings() {
  const { t } = useTranslation();
  const { preference, setPreference, currency, detectedCurrency, error } = useCurrency();
  return (
    <SettingsSection title={t('Currency')}>
      <ToggleGroup
        type="single"
        variant="outline"
        size="lg"
        value={preference.mode}
        onValueChange={(mode) => {
          if (mode === 'local' || mode === 'personal')
            setPreference({ mode, currency: preference.currency || detectedCurrency || 'EUR' });
        }}
        accessibilityLabel={t('Price currency')}
        className="w-full"
      >
        <ToggleGroupItem
          value="local"
          isFirst
          className="min-h-12 flex-1 px-2"
          accessibilityLabel={t('Bar currency')}
        >
          <Text>{t('Bar currency')}</Text>
        </ToggleGroupItem>
        <ToggleGroupItem
          value="personal"
          isLast
          className="min-h-12 flex-1 px-2"
          accessibilityLabel={t('My currency')}
        >
          <Text>{t('My currency')}</Text>
        </ToggleGroupItem>
      </ToggleGroup>
      {preference.mode === 'personal' && (
        <View className="gap-3">
          <Text className="text-sm font-semibold">
            {t('Your currency')}: {currency}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {SUPPORTED_CURRENCIES.map((code) => (
              <Button
                key={code}
                size="sm"
                variant={currency === code ? 'secondary' : 'outline'}
                accessibilityLabel={code}
                accessibilityState={{ selected: currency === code }}
                onPress={() => {
                  setPreference({ mode: 'personal', currency: code });
                }}
              >
                <Text>{code}</Text>
              </Button>
            ))}
          </View>
          {!!detectedCurrency && (
            <Button
              variant="ghost"
              onPress={() => setPreference({ mode: 'personal', currency: null })}
            >
              <Text>
                {t('Use device currency')} · {detectedCurrency}
              </Text>
            </Button>
          )}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </SettingsSection>
  );
}
