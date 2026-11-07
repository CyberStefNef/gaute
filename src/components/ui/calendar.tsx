import { View } from 'react-native';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { useCalendars } from 'expo-localization';
import { useTranslation } from '@/lib/language';
import { shiftEventDate } from '@/lib/event-schedule';
import { calendarDays } from '@/lib/plan-calendar';
import { Button } from './button';
import { Text } from './text';
import { Icon } from './icon';

export function Calendar({
  value,
  month,
  onChange,
  onMonthChange,
  markedDates = [],
  minDate,
  disabled,
}: {
  value: string;
  month: string;
  onChange: (date: string) => void;
  onMonthChange: (month: string) => void;
  markedDates?: string[];
  minDate?: string;
  disabled?: boolean;
}) {
  const { t, locale } = useTranslation();
  const firstWeekday = useCalendars()[0]?.firstWeekday ?? 2;
  const days = calendarDays(month, firstWeekday);
  const marked = new Set(markedDates);
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Button
          size="icon"
          variant="ghost"
          accessibilityLabel={t('Previous month')}
          disabled={disabled || Boolean(minDate && month <= minDate.slice(0, 7))}
          onPress={() => onMonthChange(shiftEventDate(month + '-01', -1).slice(0, 7))}
        >
          <Icon as={ChevronLeft} size={20} />
        </Button>
        <Text accessibilityRole="header" className="font-semibold">
          {new Intl.DateTimeFormat(locale, {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(new Date(month + '-01T12:00:00Z'))}
        </Text>
        <Button
          size="icon"
          variant="ghost"
          accessibilityLabel={t('Next month')}
          disabled={disabled}
          onPress={() => onMonthChange(shiftEventDate(month + '-01', 32).slice(0, 7))}
        >
          <Icon as={ChevronRight} size={20} />
        </Button>
      </View>
      <View className="flex-row">
        {days.slice(0, 7).map((day) => (
          <Text key={day} className="flex-1 text-center text-xs text-muted-foreground">
            {new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(
              new Date(day + 'T12:00:00Z'),
            )}
          </Text>
        ))}
      </View>
      {Array.from({ length: 6 }, (_, week) => (
        <View key={week} className="flex-row">
          {days.slice(week * 7, week * 7 + 7).map((day) => (
            <Button
              key={day}
              variant={day === value ? 'default' : 'ghost'}
              className={`min-h-11 flex-1 flex-col gap-0 px-0 py-1 ${day.startsWith(month) ? '' : 'opacity-40'}`}
              disabled={disabled || Boolean(minDate && day < minDate)}
              accessibilityRole="button"
              accessibilityState={{ selected: day === value }}
              accessibilityLabel={
                new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format(
                  new Date(day + 'T12:00:00Z'),
                ) + (marked.has(day) ? ` · ${t('Plans')}` : '')
              }
              onPress={() => onChange(day)}
            >
              <Text>{Number(day.slice(-2))}</Text>
              <View
                className={`h-1 w-1 rounded-full ${marked.has(day) ? (day === value ? 'bg-primary-foreground' : 'bg-primary') : 'bg-transparent'}`}
              />
            </Button>
          ))}
        </View>
      ))}
    </View>
  );
}
