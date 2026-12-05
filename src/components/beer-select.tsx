import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import Check from 'lucide-react-native/icons/check';
import { Screen } from './screen';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Text } from './ui/text';
import { ModalSafeAreaProvider } from './ui/safe-area';
import type { BeerType } from '@/lib/domain';
import { matchesBeerQuery } from '@/lib/beers';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';

export function BeerSelect({
  options,
  value,
  onSelect,
  onClose,
  emptyLabel = 'Any beer',
  backLabel = 'Back to filters',
}: {
  options: (BeerType & { venues?: number })[];
  value: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
  emptyLabel?: string;
  backLabel?: string;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const [query, setQuery] = useState('');
  const matches = useMemo(
    () => options.filter((option) => matchesBeerQuery(option, query)),
    [options, query],
  );
  function row(id: string | null, name: string, count?: number) {
    const checked = value === id;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={name}
        accessibilityState={{ checked }}
        className={
          'min-h-16 flex-row items-center gap-3 border-b border-border px-5 py-3 ' +
          (checked ? 'bg-secondary' : 'bg-background')
        }
        onPress={() => onSelect(id)}
      >
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-base font-medium">{name}</Text>
          {count !== undefined && (
            <Text className="text-xs text-muted-foreground">{t('barCount', { count })}</Text>
          )}
        </View>
        {checked && <Check size={21} color={colors.primary} />}
      </Pressable>
    );
  }
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <ModalSafeAreaProvider>
        <Screen>
          <View className="border-b border-border bg-card">
            <View className="w-full max-w-xl self-center gap-3 px-5 pb-4 pt-3">
              <View className="flex-row items-center gap-3">
                <Button
                  variant="ghost"
                  size="icon"
                  accessibilityLabel={t(backLabel)}
                  onPress={onClose}
                >
                  <ArrowLeft size={22} color={colors.foreground} />
                </Button>
                <Text accessibilityRole="header" className="text-xl font-semibold">
                  {t('Choose beer')}
                </Text>
              </View>
              <Input
                accessibilityLabel={t('Search beers')}
                placeholder={t('Search beers')}
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
                autoCapitalize="none"
                clearButtonMode="while-editing"
              />
            </View>
          </View>
          <View className="w-full max-w-xl min-h-0 flex-1 self-center">
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t('Beer')}
              className="min-h-0 flex-1"
            >
              {row(null, t(emptyLabel))}
              <FlatList
                data={matches}
                keyExtractor={(beer) => beer.id}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                initialNumToRender={12}
                windowSize={7}
                renderItem={({ item }) => row(item.id, item.name, item.venues)}
                ListEmptyComponent={
                  <Text className="p-5 text-sm text-muted-foreground">
                    {t('No beers found. Try another name.')}
                  </Text>
                }
              />
            </View>
          </View>
        </Screen>
      </ModalSafeAreaProvider>
    </Modal>
  );
}
