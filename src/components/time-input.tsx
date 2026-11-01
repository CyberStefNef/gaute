import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { useTranslation } from '@/lib/language';
import { eventTimeChoices } from '@/lib/event-schedule';
import { PlanOptions } from './plan-options';
import { Button } from './ui/button';
import { Text } from './ui/text';

export function TimeInput({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (time: string) => void;
}) {
  const { locale } = useTranslation();
  const [open, setOpen] = useState(false);
  const times = eventTimeChoices(value);
  const format = (time: string) =>
    new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(
      new Date(`2000-01-01T${time}:00Z`),
    );
  return (
    <View className="min-w-0 flex-1 gap-2">
      <Text className="text-sm text-muted-foreground">{label}</Text>
      <Button
        variant="outline"
        accessibilityLabel={`${label}: ${format(value)}`}
        disabled={disabled}
        onPress={() => setOpen(true)}
      >
        <Text>{format(value)}</Text>
      </Button>
      {open ? (
        <PlanOptions scrollable={false} title={label} close={() => setOpen(false)}>
          <FlatList
            style={{ height: 288, flexGrow: 0 }}
            data={times}
            keyExtractor={(item) => item}
            initialScrollIndex={Math.max(0, times.indexOf(value) - 2)}
            getItemLayout={(_, index) => ({ length: 48, offset: index * 48, index })}
            renderItem={({ item }) => (
              <Button
                className="h-12 py-0"
                variant={item === value ? 'secondary' : 'ghost'}
                accessibilityState={{ selected: item === value }}
                onPress={() => {
                  onChange(item);
                  setOpen(false);
                }}
              >
                <Text>{format(item)}</Text>
              </Button>
            )}
          />
        </PlanOptions>
      ) : null}
    </View>
  );
}
