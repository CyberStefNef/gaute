import { useNow } from '@/lib/use-now';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import Check from 'lucide-react-native/icons/check';
import { Button } from './ui/button';
import { Text } from './ui/text';
import { Card } from './ui/card';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { authoritativeOffers, perHalf, type Venue } from '@/lib/domain';
import { priceAvailabilityLabel } from '@/lib/price-display';
import { cityForVenue } from '@/lib/cities';
import { offerTermsLabel } from '@/lib/offer-terms';
import { priceLabel, comparisonPriceLabel, priceAccessibilityLabel } from '@/lib/price-estimates';
import { PriceEstimateNote } from './price-estimate-note';
import { PriceSourceNote } from './price-source-note';

export function VenueOffers({
  venue,
  selected,
  onSelect,
}: {
  venue: Venue;
  selected?: string;
  onSelect: (id: string) => void;
}) {
  const { t, number: money, locale } = useTranslation();
  const { format, price } = useCurrency();
  const { colors } = useAppTheme();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(20);
  const offers = authoritativeOffers(venue)
    .filter((offer) => offer.price > 0 && offer.ml > 0)
    .sort((a, b) => perHalf(a) - perHalf(b) || a.beer.localeCompare(b.beer));
  if (offers.length < 2) return null;
  const currency = cityForVenue(venue).currency;
  return (
    <Card className="mb-5 gap-0 p-3">
      <Accordion
        type="single"
        collapsible
        value={open ? 'prices' : ''}
        onValueChange={(value) => setOpen(value === 'prices')}
      >
        <AccordionItem value="prices" className="border-0">
          <AccordionTrigger
            className="min-h-11 items-center py-2"
            accessibilityLabel={t('Beer prices')}
          >
            <Text>
              {t('Beer prices')} · {offers.length}
            </Text>
          </AccordionTrigger>
          <AccordionContent className="pb-0">
            <View className="mt-2">
              {offers.slice(0, limit).map((offer) => (
                <Pressable
                  key={offer.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: offer.id === selected }}
                  accessibilityLabel={priceAccessibilityLabel(
                    offer,
                    t('Choose %{v0}, %{v1} ml for %{v2} %{v3}', {
                      v0: offer.beer,
                      v1: offer.ml,
                      v2: money(price(offer.price, offer.currency || currency).amount),
                      v3: price(offer.price, offer.currency || currency).currency,
                    }),
                    t('Estimated price'),
                    t('Estimated serving size'),
                  )}
                  className={
                    'min-h-11 flex-row items-center gap-3 rounded-lg border-b border-border px-2 py-3 ' +
                    (offer.id === selected ? 'bg-secondary' : '')
                  }
                  onPress={() => {
                    onSelect(offer.id);
                    setOpen(false);
                  }}
                >
                  <View className="min-w-0 flex-1 gap-1">
                    <Text className="text-sm font-semibold">{offer.beer}</Text>
                    <Text className="text-xs text-muted-foreground">
                      {money(offer.ml / 1000)} L ·{' '}
                      {priceLabel(offer, format(offer.price, offer.currency || currency))}
                    </Text>
                    <PriceEstimateNote offer={offer} currency={currency} />
                    <PriceSourceNote offer={offer} />
                    {!!offerTermsLabel(offer.condition, t, locale) && (
                      <Text className="text-xs text-muted-foreground">
                        {offerTermsLabel(offer.condition, t, locale)}
                      </Text>
                    )}
                    {!!priceAvailabilityLabel(offer, now) && (
                      <Text className="text-xs text-muted-foreground">
                        {t(priceAvailabilityLabel(offer, now)!)}
                      </Text>
                    )}
                  </View>
                  <View className="items-end gap-1">
                    <Text className="text-sm font-semibold text-primary">
                      {comparisonPriceLabel(
                        offer,
                        format(perHalf(offer), offer.currency || currency),
                      )}
                    </Text>
                    <Text className="text-xs text-muted-foreground">{t('per 0.5 L')}</Text>
                  </View>
                  {offer.id === selected && <Check size={16} color={colors.primary} />}
                </Pressable>
              ))}
              {offers.length > limit && (
                <Button
                  variant="ghost"
                  className="mt-2"
                  onPress={() => setLimit((count) => count + 20)}
                >
                  <Text>
                    {t('Show more')} ({offers.length - limit})
                  </Text>
                </Button>
              )}
            </View>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Card>
  );
}
