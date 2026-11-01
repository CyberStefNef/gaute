import * as v from 'valibot';
import { QueueError } from './error';
import { publicationDate } from '../src/lib/public-prices';
import { validPriceEstimate } from '../src/lib/price-estimates';
import type { PriceEstimate, VolumeEstimate } from '../src/lib/domain';
import { validUndatedPrice, validVolumeEstimate } from '../src/lib/serving-evidence';
import { validVenueAccess } from '../src/lib/venue-access';
import { validBeerCounts } from '../src/lib/tonight';
import type { SharedItem } from '../src/lib/shared-protocol';
import { isCanonicalCityId, isCurrency, type CityId, type Currency } from '../src/lib/cities';
import { safeSharedText, SHARED_CONTENT_ERROR } from '../src/lib/content-safety';

const validPushToken = (value: unknown) =>
  typeof value === 'string' && /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(value);

export function parseInput<T extends v.GenericSchema>(schema: T, value: unknown): v.InferOutput<T> {
  const result = v.safeParse(schema, value, { abortEarly: true });
  if (!result.success) throw new QueueError(400, result.issues[0].message);
  return result.output;
}
const text = (max = 2000) => v.pipe(v.string(), v.maxLength(max));
const sharedText = (max = 2000) => v.pipe(text(max), v.check(safeSharedText, SHARED_CONTENT_ERROR));
const id = (max: number) => v.pipe(text(max), v.nonEmpty());
const finite = (min = 0, max = 1e9) =>
  v.pipe(v.number(), v.finite(), v.minValue(min), v.maxValue(max));
const rank = v.pipe(
  v.number(),
  v.finite(),
  v.check((value) => Math.abs(value) < 1e12),
);
export const nameSchema = v.pipe(
  v.message(v.pipe(text(40), v.trim(), v.nonEmpty()), 'Use a name of1–40 characters'),
  v.check(safeSharedText, SHARED_CONTENT_ERROR),
);
const date = v.pipe(
  v.string(),
  v.check((value) => !!publicationDate(value)),
);
const priceEstimateSchema = v.custom<PriceEstimate>(
  (value) =>
    value !== null &&
    typeof value === 'object' &&
    validPriceEstimate(value, (value as PriceEstimate).low),
);
const itemSchema = v.pipe(
  v.looseObject({
    id: text(),
    venueId: text(),
    venue: sharedText(),
    beer: sharedText(),
    addedAt: text(),
    condition: sharedText(),
    note: sharedText(),
    done: v.boolean(),
    rank,
    kind: v.optional(v.literal('bar')),
    city: v.optional(v.custom<CityId>(isCanonicalCityId)),
    currency: v.optional(v.custom<Currency>(isCurrency)),
    source: v.optional(text()),
    sourceKind: v.optional(v.picklist(['guide', 'menu', 'imported'])),
    sourcePublishedAt: v.optional(date),
    sourceObservedAt: v.optional(date),
    sourceDateUnknown: v.optional(v.literal(true)),
    beerCounts: v.optional(v.custom<SharedItem['beerCounts']>(validBeerCounts)),
    price: v.pipe(v.number(), v.finite(), v.ltValue(10000)),
    ml: v.pipe(v.number(), v.integer(), v.maxValue(10000)),
    priceEstimate: v.optional(priceEstimateSchema),
    volumeEstimate: v.optional(v.custom<VolumeEstimate>(validVolumeEstimate)),
    deleted: v.optional(v.literal(false)),
  }),
  v.check(
    (item) =>
      (item.price > 0 && item.ml > 0) || (item.kind === 'bar' && item.price === 0 && item.ml === 0),
  ),
  v.check((item) => validPriceEstimate(item.priceEstimate, item.price)),
  v.check((item) => validUndatedPrice(item)),
);
const operationFields = {
  id: id(160),
  itemId: id(120),
  eveningRevision: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  participationRevision: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
  occurredAt: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
  privacyRevision: v.exactOptional(v.pipe(v.number(), v.safeInteger(), v.minValue(0))),
};
export const operationSchema = v.pipe(
  v.variant('type', [
    v.looseObject({ ...operationFields, type: v.literal('remove') }),
    v.looseObject({
      ...operationFields,
      type: v.literal('drink'),
      memberId: v.pipe(
        id(160),
        v.check((value) => !['__proto__', 'constructor', 'prototype'].includes(value)),
      ),
      delta: v.union([v.literal(1), v.literal(-1)]),
    }),
    v.looseObject({
      ...operationFields,
      type: v.literal('patch'),
      patch: v.pipe(
        v.strictObject({
          note: v.exactOptional(sharedText()),
          done: v.exactOptional(v.boolean()),
          rank: v.exactOptional(rank),
        }),
        v.minEntries(1),
      ),
    }),
    v.looseObject({ ...operationFields, type: v.literal('add'), item: itemSchema }),
  ]),
  v.check((operation) => operation.type !== 'add' || operation.item.id === operation.itemId),
);
export const operationsSchema = v.message(
  v.pipe(v.array(operationSchema), v.maxLength(100)),
  'Invalid queue changes',
);

const placeSchema = v.looseObject({
  id: text(200),
  name: sharedText(300),
  city: v.optional(v.custom<CityId>(isCanonicalCityId)),
  latitude: finite(-90, 90),
  longitude: finite(-180, 180),
  access: v.optional(v.custom(validVenueAccess)),
});
const walkSchema = v.looseObject({
  distance: finite(),
  duration: finite(),
  coordinates: v.pipe(
    v.array(v.strictTuple([finite(-180, 180), finite(-90, 90)])),
    v.minLength(2),
    v.maxLength(5000),
  ),
});
const planSchema = v.message(
  v.pipe(
    v.looseObject({
      start: placeSchema,
      end: placeSchema,
      stops: v.pipe(
        v.array(
          v.looseObject({
            venue: placeSchema,
            offer: v.pipe(
              v.looseObject({
                beer: sharedText(300),
                price: finite(0.01, 10000),
                ml: finite(1, 10000),
                priceEstimate: v.optional(priceEstimateSchema),
                volumeEstimate: v.optional(v.custom<VolumeEstimate>(validVolumeEstimate)),
                sourceDateUnknown: v.optional(v.literal(true)),
              }),
              v.check((offer) => validPriceEstimate(offer.priceEstimate, offer.price)),
              v.check((offer) => validUndatedPrice(offer)),
            ),
          }),
        ),
        v.maxLength(5),
      ),
      walk: walkSchema,
      direct: walkSchema,
      considered: finite(),
      requestedStops: finite(),
      maxExtraSeconds: finite(),
    }),
    v.check((plan) => plan.walk.coordinates.length + plan.direct.coordinates.length <= 5000),
  ),
  'Valid route plan required',
);
export const routeSchema = v.variant(
  'action',
  [
    v.object({ action: v.literal('remove'), id: v.message(id(120), 'Route ID required') }),
    v.object({
      action: v.literal('save'),
      id: v.message(id(120), 'Route ID required'),
      name: nameSchema,
      plan: planSchema,
    }),
  ],
  'Unknown route action',
);
export const ratingSchema = v.variant(
  'action',
  [
    v.object({
      action: v.literal('start'),
      venueId: v.message(id(120), 'Bar required'),
      venueName: v.pipe(
        v.message(id(200), 'Bar required'),
        v.check(safeSharedText, SHARED_CONTENT_ERROR),
      ),
    }),
    v.object({ action: v.literal('reveal'), roundId: id(160) }),
    v.object({
      action: v.literal('vote'),
      roundId: id(160),
      score: v.message(
        v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(5)),
        'Choose a whole-number score from1 to5',
      ),
    }),
  ],
  'Unknown rating action',
);
export const notificationSchema = v.variant(
  'action',
  [
    v.object({
      action: v.literal('read'),
      revision: v.message(
        v.pipe(v.number(), v.integer(), v.minValue(0)),
        'Invalid notification revision',
      ),
    }),
    v.object({
      action: v.picklist(['subscribe', 'unsubscribe']),
      pushToken: v.custom<string>(validPushToken, 'Invalid push token'),
      language: v.optional(v.unknown()),
    }),
  ],
  'Unknown notification action',
);
const eta = v.message(
  v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(240)),
  'Choose an arrival estimate between 1 and 240 minutes.',
);
const venueId = v.message(id(120), 'Choose a known venue');
export const presenceSchema = v.union(
  [
    v.object({ scope: v.optional(v.picklist(['member', 'group'])), venueId: v.nullable(venueId) }),
    v.object({ scope: v.literal('travel'), venueId: v.null() }),
    v.object({ scope: v.literal('travel'), venueId, etaMinutes: eta }),
    v.object({ scope: v.literal('journey'), action: v.literal('cancel') }),
    v.object({
      scope: v.literal('journey'),
      action: v.literal('travel'),
      venueId,
      etaMinutes: eta,
    }),
    v.object({ scope: v.literal('journey'), action: v.literal('arrive'), venueId }),
  ],
  'Invalid location setting',
);
// Payment version/id semantics remain in the shared payment state machine.
export const paymentSchema = v.object({
  action: v.picklist(['start', 'paid', 'undo'], 'Unknown payment action'),
  id: v.optional(v.unknown()),
  expectedVersion: v.optional(v.unknown()),
});
export const memberSchema = v.pipe(
  v.unknown(),
  v.check((value) => !Array.isArray(value), 'Request object required'),
  v.object({ name: v.optional(nameSchema) }),
);
export const changesSchema = v.object({ operations: v.unknown() });
