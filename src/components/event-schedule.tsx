import { useState } from 'react';
import { FlatList, Modal, View } from 'react-native';
import CalendarDays from 'lucide-react-native/icons/calendar-days';
import Clock from 'lucide-react-native/icons/clock';
import X from 'lucide-react-native/icons/x';
import { useTranslation } from '@/lib/language';
import { resolveSocialNight } from '@/lib/social-night';
import { eventTimeChoices, shiftEventDate } from '@/lib/event-schedule';
import { ModalSafeAreaProvider, SafeAreaView } from './ui/safe-area';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';
import { Calendar } from './ui/calendar';

export function EventSchedule({
  date,
  time,
  timeZone,
  disabled,
  requiredTime = false,
  onChange,
}: {
  date: string;
  time: string;
  timeZone: string;
  disabled?: boolean;
  requiredTime?: boolean;
  onChange: (date: string, time: string) => void;
}) {
  const { t, locale } = useTranslation();
  const [picker, setPicker] = useState<'date' | 'time'>();
  const [month, setMonth] = useState(date.slice(0, 7));
  const [tonight] = useState(() => resolveSocialNight(Date.now(), timeZone).date);
  const [deviceZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const tomorrow = shiftEventDate(tonight, 1);
  const formattedDate = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
  const times = eventTimeChoices(time);
  const timeLabel = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    }).format(new Date(`2000-01-01T${value}:00Z`));
  const close = () => setPicker(undefined);
  return (
    <View className="gap-3">
      <Text className="font-semibold">{t('When?')}</Text>
      <View className="flex-row flex-wrap gap-2">
        {[
          [tonight, 'Tonight'],
          [tomorrow, 'Tomorrow'],
        ].map(([value, label]) => (
          <Button
            key={label}
            variant={date === value ? 'secondary' : 'outline'}
            size="sm"
            disabled={disabled}
            accessibilityState={{ selected: date === value }}
            onPress={() => onChange(value, time)}
          >
            <Text>{t(label)}</Text>
          </Button>
        ))}
        <Button
          variant={date !== tonight && date !== tomorrow ? 'secondary' : 'outline'}
          size="sm"
          disabled={disabled}
          accessibilityLabel={t('Choose date')}
          onPress={() => {
            setMonth(date.slice(0, 7));
            setPicker('date');
          }}
        >
          <Icon as={CalendarDays} size={16} />
          <Text>{date !== tonight && date !== tomorrow ? formattedDate : t('Choose date')}</Text>
        </Button>
      </View>
      <Button
        variant="outline"
        className="justify-start"
        disabled={disabled}
        accessibilityLabel={
          time ? t('Change time: %{v0}', { v0: timeLabel(time) }) : t('Add a time')
        }
        onPress={() => setPicker('time')}
      >
        <Icon as={Clock} size={18} />
        <Text>{time ? timeLabel(time) : t('Time to be decided')}</Text>
      </Button>
      {timeZone !== deviceZone ? (
        <Text className="text-muted-foreground text-sm">
          {t('Times in %{v0}', { v0: timeZone.split('/').at(-1)!.replaceAll('_', ' ') })}
        </Text>
      ) : null}
      <Modal visible={Boolean(picker)} transparent animationType="fade" onRequestClose={close}>
        <ModalSafeAreaProvider>
          <SafeAreaView className="flex-1 items-center justify-center bg-black/60 p-4">
            <View
              accessibilityViewIsModal
              className="bg-background border-border w-full max-w-sm gap-3 rounded-xl border p-3"
            >
              <View className="flex-row items-center justify-between">
                <Text accessibilityRole="header" className="px-1 text-lg font-semibold">
                  {t(picker === 'date' ? 'Choose date' : 'Choose time')}
                </Text>
                <Button variant="ghost" size="icon" accessibilityLabel={t('Close')} onPress={close}>
                  <Icon as={X} size={20} />
                </Button>
              </View>
              {picker === 'date' ? (
                <Calendar
                  value={date}
                  month={month}
                  onMonthChange={setMonth}
                  onChange={(day) => {
                    onChange(day, time);
                    close();
                  }}
                />
              ) : picker === 'time' ? (
                <>
                  {!requiredTime ? (
                    <Button
                      variant="outline"
                      onPress={() => {
                        onChange(date, '');
                        close();
                      }}
                    >
                      <Text>{t('Time to be decided')}</Text>
                    </Button>
                  ) : null}
                  <FlatList
                    style={{ height: 264, flexGrow: 0 }}
                    data={times}
                    keyExtractor={(value) => value}
                    initialScrollIndex={Math.max(0, times.indexOf(time || '19:00') - 2)}
                    getItemLayout={(_, index) => ({ length: 48, offset: index * 48, index })}
                    renderItem={({ item }) => (
                      <Button
                        className="h-12 py-0"
                        variant={time === item ? 'secondary' : 'ghost'}
                        accessibilityState={{ selected: time === item }}
                        onPress={() => {
                          onChange(date, item);
                          close();
                        }}
                      >
                        <Text>{timeLabel(item)}</Text>
                      </Button>
                    )}
                  />
                </>
              ) : null}
            </View>
          </SafeAreaView>
        </ModalSafeAreaProvider>
      </Modal>
    </View>
  );
}
