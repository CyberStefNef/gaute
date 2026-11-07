import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Text } from '@/components/ui/text';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useAppTheme } from '@/lib/appearance';
import { useTranslation } from '@/lib/language';
import Minus from 'lucide-react-native/icons/minus';
import Plus from 'lucide-react-native/icons/plus';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { View } from 'react-native';

export function RoutePreferences({
  stops,
  extra,
  spacing,
  exact,
  onStopsChange,
  onExtraChange,
  onSpacingChange,
  onExactChange,
}: {
  stops: number;
  extra: number;
  spacing: number;
  exact: boolean;
  onStopsChange: Dispatch<SetStateAction<number>>;
  onExtraChange: (value: number) => void;
  onSpacingChange: (value: number) => void;
  onExactChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);

  return (
    <Card className="gap-3 p-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-medium">{t('Beer stops')}</Text>
        <View className="flex-row items-center rounded-md border border-border">
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 rounded-r-none"
            disabled={stops <= 1}
            accessibilityLabel={t('Fewer beer stops')}
            onPress={() => onStopsChange((current) => Math.max(1, current - 1))}
          >
            <Minus size={16} color={colors.foreground} />
          </Button>
          <Text
            accessibilityLiveRegion="polite"
            className="min-w-7 px-1 text-center text-sm font-semibold"
          >
            {stops}
          </Text>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 rounded-l-none"
            accessibilityLabel={t('More beer stops')}
            onPress={() => onStopsChange((current) => current + 1)}
          >
            <Plus size={16} color={colors.foreground} />
          </Button>
        </View>
      </View>
      <View className="gap-2">
        <Text className="text-sm font-medium">{t('Extra walking')}</Text>
        <ToggleGroup
          type="single"
          variant="outline"
          value={String(extra)}
          accessibilityLabel={t('Extra walking time')}
          className="w-full"
          onValueChange={(value) => {
            if (value) onExtraChange(Number(value));
          }}
        >
          {[5, 10, 20, 30].map((minutes, i) => (
            <ToggleGroupItem
              key={minutes}
              value={String(minutes)}
              isFirst={i === 0}
              isLast={i === 3}
              className="min-h-11 flex-1 px-1"
              accessibilityLabel={minutes + t(' minutes extra walking')}
            >
              <Text>
                +{minutes} {t('min')}
              </Text>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </View>
      <Accordion
        type="single"
        collapsible
        value={open ? 'preferences' : ''}
        onValueChange={(value) => setOpen(value === 'preferences')}
      >
        <Separator />
        <AccordionItem value="preferences" className="border-0">
          <AccordionTrigger
            className="min-h-14 items-center gap-2 py-3"
            accessibilityLabel={t('More options')}
          >
            <View className="min-w-0 flex-1">
              <Text className="text-left text-sm font-medium">{t('More options')}</Text>
              <Text numberOfLines={1} className="text-left text-xs text-muted-foreground">
                {t(spacing > 0 ? 'Spread out' : 'Cheapest')} ·{' '}
                {t(exact ? 'Only 0.5 L servings' : 'All serving sizes')}
              </Text>
            </View>
          </AccordionTrigger>
          <AccordionContent className="pb-0">
            <View className="gap-2 pt-2">
              <ToggleGroup
                type="single"
                variant="outline"
                value={String(spacing)}
                accessibilityLabel={t('Stop selection')}
                className="w-full"
                onValueChange={(value) => {
                  if (value) onSpacingChange(Number(value));
                }}
              >
                {[
                  { label: 'Spread out', value: 500 },
                  { label: 'Cheapest', value: 0 },
                ].map((option, i) => (
                  <ToggleGroupItem
                    key={option.value}
                    value={String(option.value)}
                    isFirst={i === 0}
                    isLast={i === 1}
                    className="min-h-11 flex-1"
                  >
                    <Text>{t(option.label)}</Text>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <Text className="text-xs text-muted-foreground">
                {spacing > 0
                  ? t('At least %{distance} m walking between bars', { distance: spacing })
                  : t('Choose the cheapest stops along the walk.')}
              </Text>
              <View className="flex-row items-center gap-1">
                <Checkbox
                  nativeID="route-half"
                  accessibilityLabel={t('Only 0.5 L servings')}
                  checked={exact}
                  onCheckedChange={onExactChange}
                />
                <Label
                  htmlFor="route-half"
                  className="flex-1"
                  onPress={() => onExactChange(!exact)}
                >
                  {t('Only 0.5 L servings')}
                </Label>
              </View>
            </View>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
