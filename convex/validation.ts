import * as v from 'valibot';
import { QueueError } from './error';
import { publicationDate, publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import type { RoutePlan } from '../src/lib/routes';
import { validPriceEstimate } from '../src/lib/price-estimates';
import {
  EVIDENCE_LIMITS,
  validUndatedPrice,
  validVolumeEstimate,
} from '../src/lib/serving-evidence';
import { VENUE_ACCESS_LABELS, validVenueAccess } from '../src/lib/venue-access';
import { validBeerCounts } from '../src/lib/tonight';
import type { SharedItem } from '../src/lib/shared-protocol';
import { isCanonicalCityId, isCurrency, type CityId, type Currency } from '../src/lib/cities';
import { safeSharedText, SHARED_CONTENT_ERROR } from '../src/lib/content-safety';

const validPushToken = (value: unknown) =>
  typeof value === 'string' &&
  value.length <= 512 &&
  /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(value);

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
const creationToken = v.pipe(
  v.string(),
  v.regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid group preparation'),
);
export const creationPreparationSchema = v.object({
  token: creationToken,
  adminToken: creationToken,
  memberToken: creationToken,
});
const date = v.pipe(
  text(100),
  v.check((value) => !!publicationDate(value)),
);
const evidenceFields = {
  basis: v.pipe(
    sharedText(EVIDENCE_LIMITS.basis),
    v.check((value) => !!value.trim()),
  ),
  confidence: v.picklist(['low', 'medium']),
  sources: v.pipe(
    v.array(text(EVIDENCE_LIMITS.source)),
    v.minLength(1),
    v.maxLength(EVIDENCE_LIMITS.sources),
  ),
};
const priceEstimateSchema = v.pipe(
  v.object({
    ...evidenceFields,
    low: finite(0, Number.MAX_VALUE),
    high: finite(0, Number.MAX_VALUE),
  }),
  v.check((value) => validPriceEstimate(value, value.low)),
);
const volumeEstimateSchema = v.pipe(
  v.object({
    ...evidenceFields,
    alternativesMl: v.pipe(v.array(finite(0, 10000)), v.maxLength(EVIDENCE_LIMITS.alternatives)),
  }),
  v.check((value) => validVolumeEstimate(value)),
);
const beerCountsSchema = v.pipe(
  v.record(
    v.pipe(
      id(160),
      v.check((value) => !['__proto__', 'constructor', 'prototype'].includes(value)),
    ),
    v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999)),
  ),
  v.maxEntries(50),
  v.check((value) => validBeerCounts(value)),
);
const optionalItemFields = {
  kind: v.optional(v.literal('bar')),
  city: v.optional(v.custom<CityId>(isCanonicalCityId)),
  currency: v.optional(v.custom<Currency>(isCurrency)),
  source: v.optional(text()),
  sourceKind: v.optional(v.picklist(['guide', 'menu', 'imported'])),
  sourcePublishedAt: v.optional(date),
  sourceObservedAt: v.optional(date),
  sourceDateUnknown: v.optional(v.literal(true)),
  beerCounts: v.optional(beerCountsSchema),
  priceEstimate: v.optional(priceEstimateSchema),
  volumeEstimate: v.optional(volumeEstimateSchema),
};
const itemFields = {
  id: id(120),
  venueId: id(120),
  venue: sharedText(300),
  beer: sharedText(300),
  addedAt: text(100),
  condition: sharedText(),
  note: sharedText(),
  done: v.boolean(),
  rank,
  price: v.pipe(v.number(), v.finite(), v.ltValue(10000)),
  ml: v.pipe(v.number(), v.integer(), v.maxValue(10000)),
  ...optionalItemFields,
};
const payloadFits = (value: unknown, limit: number) =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength <= limit;
const projectedFits = <T>(value: T, limit: number, project: (value: T) => unknown) => {
  try {
    return payloadFits(value, limit) && payloadFits(project(value), limit);
  } catch {
    return false;
  }
};
const validSharedItem = (item: SharedItem) =>
  (item.price > 0 && item.ml > 0) || (item.kind === 'bar' && item.price === 0 && item.ml === 0);
const itemSchema = v.pipe(
  v.object({ ...itemFields, deleted: v.optional(v.literal(false)) }),
  v.check((value) => validSharedItem(value)),
  v.check((item) => validPriceEstimate(item.priceEstimate, item.price)),
  v.check((item) => validUndatedPrice(item)),
  v.check(
    (item) => projectedFits(item, 16 * 1024, publicPlannedBeer),
    'Queue item exceeds its 16 KiB limit',
  ),
);
const storedItemSchema = v.pipe(
  v.object({
    ...itemFields,
    // Reserve the tombstone field before a later removal so deletion cannot
    // push an otherwise valid record over its payload budget.
    deleted: v.optional(v.boolean(), false),
    createdByMemberId: v.optional(id(160)),
    noteByMemberId: v.optional(id(160)),
  }),
  v.check((value) => validSharedItem(value)),
  v.check((item) => validPriceEstimate(item.priceEstimate, item.price)),
  v.check((item) => validUndatedPrice(item)),
  v.check((item) => projectedFits(item, 16 * 1024, publicPlannedBeer)),
);
export function normalizeStoredItem(value: unknown): SharedItem | null {
  const parsed = v.safeParse(storedItemSchema, value);
  return parsed.success ? parsed.output : null;
}
/** Repair legacy metadata without turning an inferred tariff into an observed price. */
export function repairStoredItem(value: unknown): SharedItem | null {
  let parsed = v.safeParse(storedItemSchema, value);
  if (parsed.success) return parsed.output;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const repaired: Record<string, unknown> = { ...value };
  let inferredInvalid = false;
  for (const [field, schema] of Object.entries(optionalItemFields)) {
    const metadata = v.safeParse(schema, repaired[field]);
    if (!metadata.success) {
      delete repaired[field];
      if (['priceEstimate', 'volumeEstimate', 'currency'].includes(field)) inferredInvalid = true;
    } else if (metadata.output !== undefined) repaired[field] = metadata.output;
  }
  const unprice = () => {
    repaired.kind = 'bar';
    repaired.price = 0;
    repaired.ml = 0;
    for (const field of [
      'priceEstimate',
      'volumeEstimate',
      'source',
      'sourceKind',
      'sourcePublishedAt',
      'sourceObservedAt',
      'sourceDateUnknown',
    ])
      delete repaired[field];
  };
  if (inferredInvalid || !validUndatedPrice(repaired)) unprice();
  parsed = v.safeParse(storedItemSchema, repaired);
  if (parsed.success) return parsed.output;
  unprice();
  parsed = v.safeParse(storedItemSchema, repaired);
  if (parsed.success) return parsed.output;
  delete repaired.beerCounts;
  parsed = v.safeParse(storedItemSchema, repaired);
  return parsed.success ? parsed.output : null;
}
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
    v.object({ ...operationFields, type: v.literal('remove') }),
    v.object({
      ...operationFields,
      type: v.literal('drink'),
      memberId: v.pipe(
        id(160),
        v.check((value) => !['__proto__', 'constructor', 'prototype'].includes(value)),
      ),
      delta: v.union([v.literal(1), v.literal(-1)]),
    }),
    v.object({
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
    v.object({ ...operationFields, type: v.literal('add'), item: itemSchema }),
  ]),
  v.check((operation) => operation.type !== 'add' || operation.item.id === operation.itemId),
);
export const operationsSchema = v.message(
  v.pipe(v.array(operationSchema), v.maxLength(100)),
  'Invalid queue changes',
);

const accessSchema = v.pipe(
  v.object({
    type: v.picklist(Object.keys(VENUE_ACCESS_LABELS) as (keyof typeof VENUE_ACCESS_LABELS)[]),
    source: text(),
    checkedAt: text(100),
    notes: sharedText(),
  }),
  v.check((value) => validVenueAccess(value)),
);
const placeSchema = v.object({
  id: text(200),
  name: sharedText(300),
  detail: v.optional(sharedText(500)),
  address: v.optional(sharedText(500)),
  city: v.optional(v.custom<CityId>(isCanonicalCityId)),
  latitude: finite(-90, 90),
  longitude: finite(-180, 180),
  access: v.optional(accessSchema),
});
const walkSchema = v.object({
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
    v.object({
      start: placeSchema,
      end: placeSchema,
      stops: v.pipe(
        v.array(
          v.object({
            venue: v.object({ ...placeSchema.entries, address: v.optional(sharedText(500), '') }),
            offer: v.pipe(
              v.object({
                id: id(200),
                condition: sharedText(),
                checkedAt: v.optional(text(100), ''),
                sourceKind: v.optional(v.picklist(['guide', 'menu', 'imported']), 'imported'),
                source: v.optional(text()),
                sourcePublishedAt: v.optional(date),
                sourceObservedAt: v.optional(date),
                currency: v.optional(v.custom<Currency>(isCurrency)),
                beerTypeId: v.optional(text(200)),
                menuBeer: v.optional(sharedText(300)),
                beer: sharedText(300),
                price: finite(0.01, 10000),
                ml: finite(1, 10000),
                priceEstimate: v.optional(priceEstimateSchema),
                volumeEstimate: v.optional(volumeEstimateSchema),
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
      requestedStops: v.pipe(finite(1, 5), v.integer()),
      maxExtraSeconds: finite(0, 3600),
      minSpacingMeters: v.optional(finite(0, 2000)),
      mode: v.optional(v.picklist(['spread', 'cheapest'])),
      excludedVenueIds: v.optional(v.pipe(v.array(id(200)), v.maxLength(300))),
      exactHalf: v.optional(v.boolean()),
    }),
    v.check((plan) => plan.walk.coordinates.length + plan.direct.coordinates.length <= 5000),
    v.check((plan) => projectedFits(plan as unknown as RoutePlan, 128 * 1024, publicSavedPlan)),
  ),
  'Valid route plan required',
);
export const storedRouteSchema = v.object({
  id: id(120),
  name: v.pipe(sharedText(100), v.trim(), v.nonEmpty()),
  plan: planSchema,
  createdAt: text(100),
  createdByMemberId: v.optional(id(160)),
});
export const routeSchema = v.variant(
  'action',
  [
    v.object({ action: v.literal('remove'), id: v.message(id(120), 'Route ID required') }),
    v.object({
      action: v.literal('save'),
      id: v.message(id(120), 'Route ID required'),
      name: v.pipe(sharedText(100), v.trim(), v.nonEmpty()),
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
      action: v.literal('consent'),
      consentId: id(160),
      consentRevision: v.pipe(
        v.number(),
        v.integer(),
        v.minValue(1),
        v.maxValue(Number.MAX_SAFE_INTEGER),
      ),
      consentEnabled: v.boolean(),
    }),
    v.object({
      action: v.picklist(['subscribe', 'unsubscribe']),
      pushToken: v.custom<string>(validPushToken, 'Invalid push token'),
      language: v.optional(v.unknown()),
      consentId: v.optional(id(160)),
      consentRevision: v.optional(
        v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(Number.MAX_SAFE_INTEGER)),
      ),
      consentEnabled: v.optional(v.boolean()),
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
  expectedRoundId: v.optional(v.nullable(id(160))),
});
export const memberSchema = v.pipe(
  v.unknown(),
  v.check((value) => !Array.isArray(value), 'Request object required'),
  v.object({
    name: v.optional(nameSchema),
    joinToken: v.optional(
      v.pipe(
        v.string(),
        v.regex(/^join\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/, 'Invalid join request'),
      ),
    ),
  }),
);
