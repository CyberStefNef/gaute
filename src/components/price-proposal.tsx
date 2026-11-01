import React, { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { BeerSelect } from './beer-select';
import { proposalBeerOptions } from '@/lib/proposal-beers';
import { Input } from './ui/input';
import type { Catalogue, Offer, Venue } from '@/lib/domain';
import { cityForVenue } from '@/lib/cities';
import { useTranslation } from '@/lib/language';
import { useCatalogueApiBase, useCatalogueData } from '@/lib/catalogue-provider';
import { getPriceCheckInPosition } from '@/lib/location';
import {
  PRICE_PROPOSAL_CONDITIONS,
  validatePriceCheckIn,
  validatePriceProposal,
  type PriceProposalCondition,
} from '@/lib/price-proposals';
import { unsizedPricesForDisplay } from '@/lib/serving-evidence';
import { useNow } from '@/lib/use-now';

const selectBeerTypes = (catalogue: Catalogue) => catalogue.beerTypes ?? [];

type CheckIn = { token: string; expiresAt: number };
export function PriceProposal({ venue, offer }: { venue: Venue; offer?: Offer }) {
  const { t } = useTranslation();
  const base = useCatalogueApiBase();
  const now = useNow();
  const [checkIn, setCheckIn] = useState<CheckIn>();
  const types = useCatalogueData(selectBeerTypes);
  const beers = useMemo(() => proposalBeerOptions(types, venue), [types, venue]);
  const [beerTypeId, setBeerTypeId] = useState<string | null>(null);
  const [beerSelectOpen, setBeerSelectOpen] = useState(false);
  const [ml, setMl] = useState(offer ? String(offer.ml) : '500');
  const [price, setPrice] = useState('');
  const [condition, setCondition] = useState<PriceProposalCondition>('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const validCheckIn = checkIn && checkIn.expiresAt > now.getTime();
  const currency = cityForVenue(venue).currency;
  const hasPrice = !!offer || unsizedPricesForDisplay(venue).length > 0;

  async function post(action: string, body: unknown) {
    let response: Response;
    try {
      response = await fetch(
        `${base}/api/price-proposals/${encodeURIComponent(venue.id)}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20000),
        },
      );
    } catch {
      throw Error('Could not connect. Your draft is still here. Try again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Error(
        (response.status === 400 || response.status === 429) && typeof data.error === 'string'
          ? data.error
          : 'Could not connect. Your draft is still here. Try again.',
      );
    }
    return response.json();
  }
  async function act(submit: boolean) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      if (!submit) {
        const position = await getPriceCheckInPosition();
        validatePriceCheckIn(venue, position);
        setCheckIn(await post('check-in', { position }));
      } else {
        if (!checkIn || checkIn.expiresAt <= Date.now()) {
          setCheckIn(undefined);
          throw Error('Check in at the bar again to propose a price.');
        }
        const proposal = validatePriceProposal({
          ...(beerTypeId ? { beerTypeId } : {}),
          ml: Number(ml.replace(',', '.')),
          price: Number(price.replace(',', '.')),
          condition,
        });
        await post('submit', { token: checkIn.token, proposal });
        setSent(true);
        setCheckIn(undefined);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not connect. Your draft is still here. Try again.',
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  if (sent)
    return (
      <Text accessibilityLiveRegion="polite" className="mt-2 text-sm text-muted-foreground">
        {t('Thanks for the price!')}
      </Text>
    );
  return (
    <View className={validCheckIn ? 'mt-4 gap-3 border-t border-border pt-4' : 'gap-1'}>
      {!validCheckIn ? (
        <Button
          variant="link"
          size="sm"
          className="self-start px-0"
          disabled={busy}
          onPress={() => void act(false)}
        >
          <Text>
            {t(busy ? 'Checking location…' : hasPrice ? 'Price is wrong?' : 'Know the price?')}
          </Text>
        </Button>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" className="text-sm">
            {t('Checked in · submit within 10 minutes')}
          </Text>
          <View className="flex-row gap-3">
            <View className="flex-1 gap-2">
              <Text>{t('Serving size (ml)')}</Text>
              <Input
                accessibilityLabel={t('Serving size (ml)')}
                value={ml}
                onChangeText={setMl}
                keyboardType="number-pad"
                maxLength={4}
                editable={!busy}
              />
            </View>
            <View className="flex-1 gap-2">
              <Text>
                {t('Price')} ({currency})
              </Text>
              <Input
                accessibilityLabel={`${t('Price')} (${currency})`}
                value={price}
                onChangeText={setPrice}
                keyboardType="decimal-pad"
                maxLength={8}
                editable={!busy}
              />
            </View>
          </View>
          <Text>{t('Beer name (optional)')}</Text>
          <Button
            variant="outline"
            disabled={busy}
            accessibilityLabel={t('Choose beer')}
            accessibilityState={{ expanded: beerSelectOpen }}
            onPress={() => setBeerSelectOpen(true)}
          >
            <Text className="min-w-0 flex-1 text-left" numberOfLines={2}>
              {beerTypeId
                ? (beers.find((option) => option.id === beerTypeId)?.name ?? t('Selected beer'))
                : t('Choose beer')}
            </Text>
          </Button>
          {beerSelectOpen && (
            <BeerSelect
              options={beers}
              value={beerTypeId}
              emptyLabel="Skip beer name"
              backLabel="Back to price proposal"
              onSelect={(id) => {
                setBeerTypeId(id);
                setBeerSelectOpen(false);
              }}
              onClose={() => setBeerSelectOpen(false)}
            />
          )}
          <Text>{t('Conditions (optional)')}</Text>
          <View
            role="radiogroup"
            accessibilityLabel={t('Conditions (optional)')}
            className="flex-row flex-wrap gap-2"
          >
            {PRICE_PROPOSAL_CONDITIONS.map((preset) => (
              <Button
                key={preset.value}
                role="radio"
                accessibilityState={{ checked: condition === preset.value }}
                variant={condition === preset.value ? 'secondary' : 'outline'}
                className="min-h-12 min-w-32 grow"
                disabled={busy}
                onPress={() => setCondition(preset.value)}
              >
                <Text>{t(preset.label)}</Text>
              </Button>
            ))}
          </View>
          <Button disabled={busy || !ml || !price} onPress={() => void act(true)}>
            <Text>{t(busy ? 'Sending…' : 'Submit price proposal')}</Text>
          </Button>
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(error)}
        </Text>
      )}
    </View>
  );
}
