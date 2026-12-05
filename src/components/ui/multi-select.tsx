import { useMemo, useState } from 'react';
import {
  FlatList,
  View,
  Modal,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import Check from 'lucide-react-native/icons/check';
import ChevronsUpDown from 'lucide-react-native/icons/chevrons-up-down';
import X from 'lucide-react-native/icons/x';
import * as Dialog from '@rn-primitives/dialog';
import { useTranslation } from '@/lib/language';
import { Button } from './button';
import { Input } from './input';
import { Text } from './text';
import { Icon } from './icon';
import { ModalSafeAreaProvider, SafeAreaView } from './safe-area';

export type SelectOption = { value: string; label: string };
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  disabled,
  loading,
  error,
}: {
  label: string;
  options: SelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const [contentHeight, setContentHeight] = useState(
    Math.min(280, Math.max(1, options.length) * 48),
  );
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState('');
  const selected = options.filter((option) => value.includes(option.value));
  const filtered = useMemo(
    () =>
      options.filter((option) =>
        option.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
      ),
    [options, search],
  );
  return (
    <>
      <Button
        variant="outline"
        className="h-12 justify-between rounded-md border border-input bg-background px-3"
        disabled={disabled}
        accessibilityRole="combobox"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setSearch('');
          setOpen(true);
        }}
      >
        <Text className="min-w-0 flex-1 text-left">
          {selected.length ? t('%{count} selected', { count: selected.length }) : label}
        </Text>
        <Icon as={ChevronsUpDown} size={18} />
      </Button>
      {selected.length ? (
        <Text className="text-sm text-muted-foreground" numberOfLines={2}>
          {selected.map((option) => option.label).join(', ')}
        </Text>
      ) : null}
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <ModalSafeAreaProvider>
          <SafeAreaView className="flex-1 bg-black/50 p-4" style={{ justifyContent: 'center' }}>
            <KeyboardAvoidingView
              style={{ flexShrink: 1 }}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <Dialog.Root open={open} onOpenChange={setOpen} style={{ flexShrink: 1 }}>
                <Dialog.Content
                  accessibilityViewIsModal
                  className="w-full max-w-lg self-center rounded-lg border border-border bg-background p-4"
                  style={{ maxHeight: 600, flexShrink: 1 }}
                >
                  <View className="mb-3 flex-row items-center justify-between gap-2">
                    <Dialog.Title className="min-w-0 flex-1 text-lg font-semibold text-foreground">
                      {label}
                    </Dialog.Title>
                    <Button
                      size="icon"
                      variant="ghost"
                      accessibilityLabel={t('Close')}
                      onPress={() => setOpen(false)}
                    >
                      <Icon as={X} size={20} />
                    </Button>
                  </View>
                  <Input
                    accessibilityLabel={t('Search friends')}
                    placeholder={t('Search friends')}
                    value={search}
                    onChangeText={setSearch}
                    autoCorrect={false}
                  />
                  <FlatList
                    style={{
                      height: Math.min(280, height * 0.32, contentHeight || 48),
                      flexGrow: 0,
                      flexShrink: 1,
                    }}
                    onContentSizeChange={(_, next) => setContentHeight(next)}
                    keyboardShouldPersistTaps="handled"
                    data={filtered}
                    keyExtractor={(item) => item.value}
                    ListEmptyComponent={
                      <Text className="py-4 text-sm text-muted-foreground">
                        {t(error || (loading ? 'Loading…' : 'No friends found.'))}
                      </Text>
                    }
                    renderItem={({ item }) => (
                      <Button
                        variant="ghost"
                        className="min-h-12 justify-start gap-3 px-1"
                        disabled={disabled}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: value.includes(item.value) }}
                        onPress={() =>
                          onChange(
                            value.includes(item.value)
                              ? value.filter((id) => id !== item.value)
                              : [...value, item.value],
                          )
                        }
                      >
                        <View
                          className={`h-5 w-5 items-center justify-center rounded border ${value.includes(item.value) ? 'border-primary bg-primary' : 'border-input'}`}
                        >
                          {value.includes(item.value) ? (
                            <Icon as={Check} size={14} className="text-primary-foreground" />
                          ) : null}
                        </View>
                        <Text className="min-w-0 flex-1 text-left">{item.label}</Text>
                      </Button>
                    )}
                  />
                  <View className="mt-3 flex-row justify-end gap-2">
                    <Button
                      variant="ghost"
                      disabled={disabled || !selected.length}
                      onPress={() => onChange([])}
                    >
                      <Text>{t('Clear selection')}</Text>
                    </Button>
                    <Button onPress={() => setOpen(false)}>
                      <Text>{t('Done')}</Text>
                    </Button>
                  </View>
                </Dialog.Content>
              </Dialog.Root>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </ModalSafeAreaProvider>
      </Modal>
    </>
  );
}
