// Agent-facing shape. The server remains authoritative for evidence, current
// revisions, city currencies, bounds and duplicate validation.
const text = { type: 'string' };
const day = {
  type: 'string',
  description: 'Actual YYYY-MM-DD date; inspection is not a new source publication date.',
};
const quote = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: text,
    beer: text,
    beerTypeId: text,
    menuBeer: text,
    price: { type: 'number', exclusiveMinimum: 0 },
    currency: { enum: ['NOK', 'SEK', 'DKK', 'EUR', 'GBP'] },
    condition: {
      type: 'string',
      description:
        'Literal serving and applicability restrictions; normalize supported weekly times without dropping qualifications.',
    },
    checkedAt: day,
    source: { type: 'string', format: 'uri' },
    sourceKind: {
      enum: ['menu', 'guide', 'imported'],
      description:
        'New observations use menu or guide. Imported observations may only be carried over unchanged.',
    },
    sourcePublishedAt: day,
    sourceObservedAt: day,
    sourceDateUnknown: { const: true },
    priceEstimate: {
      type: 'object',
      description: 'Only unchanged existing estimates may be preserved.',
    },
    volumeEstimate: {
      type: 'object',
      description: 'Only unchanged existing estimates may be preserved.',
    },
  },
  required: ['id', 'beer', 'price', 'condition', 'checkedAt'],
};
const offer = {
  ...quote,
  properties: { ...quote.properties, ml: { type: 'number', exclusiveMinimum: 0 } },
  required: [...quote.required, 'ml'],
};
export const submissionSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    operation: { enum: ['add', 'update'] },
    expectedRevision: {
      type: 'string',
      pattern: '^[a-f0-9]{64}$',
      description: 'Required for updates: use the current revision returned by get_venue.',
    },
    venue: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: text,
        city: text,
        name: text,
        address: text,
        latitude: { type: ['number', 'null'] },
        longitude: { type: ['number', 'null'] },
        aliases: { type: 'array', items: text },
        googlePlaceId: text,
        googleMapsUrl: { type: 'string', format: 'uri' },
        offers: { type: 'array', maxItems: 100, items: offer },
        unsizedPrices: { type: 'array', maxItems: 100, items: quote },
        access: {
          type: 'object',
          description:
            'Access type, public source, checkedAt and literal notes; preserve existing restrictions.',
        },
        availability: {
          type: 'object',
          description:
            'Open/temporarily-closed/permanently-closed status with source and checkedAt.',
        },
      },
      required: ['id', 'city', 'name', 'address', 'latitude', 'longitude', 'offers'],
    },
    evidence: {
      type: 'array',
      minItems: 1,
      maxItems: 20,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { url: { type: 'string', format: 'uri' }, checkedAt: day, note: text },
        required: ['url', 'checkedAt', 'note'],
      },
    },
  },
  required: ['operation', 'venue', 'evidence'],
};
