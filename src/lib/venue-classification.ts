export const VENUE_PRIMARY_TYPES = [
  'bar',
  'restaurant-bar',
  'restaurant',
  'cafe',
  'event-venue',
  'hotel',
  'activity-venue',
  'institution',
  'other',
  'unknown',
] as const;

export const VENUE_ACTIVITIES = [
  'bar',
  'dining',
  'weddings',
  'private-events',
  'conference',
  'cafe',
  'hotel',
  'entertainment',
  'institutional',
  'retail',
] as const;

export type VenuePrimaryType = (typeof VENUE_PRIMARY_TYPES)[number];
export type VenueActivity = (typeof VENUE_ACTIVITIES)[number];
export type VenueClassification = {
  primaryType: VenuePrimaryType;
  activities: VenueActivity[];
  confidence: 'high' | 'medium' | 'low';
  sources: string[];
  source?: string;
  checkedAt: string;
  notes: string;
  candidateType?: Exclude<VenuePrimaryType, 'unknown'>;
};

function publicSource(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\/\S+$/.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const date = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/,
  );
  if (!date || !Number.isFinite(Date.parse(value))) return false;
  const year = Number(date[1]),
    month = Number(date[2]),
    day = Number(date[3]);
  return (
    month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
  );
}

function knownPrimaryType(value: unknown): value is Exclude<VenuePrimaryType, 'unknown'> {
  return value !== 'unknown' && VENUE_PRIMARY_TYPES.some((type) => type === value);
}

/** Missing metadata is compatible with older catalogues; evidence is required for known types. */
export function validVenueClassification(value: unknown): value is VenueClassification | undefined {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const classification = value as VenueClassification;
  return (
    VENUE_PRIMARY_TYPES.includes(classification.primaryType) &&
    Array.isArray(classification.activities) &&
    classification.activities.every((activity) => VENUE_ACTIVITIES.includes(activity)) &&
    new Set(classification.activities).size === classification.activities.length &&
    ['high', 'medium', 'low'].includes(classification.confidence) &&
    Array.isArray(classification.sources) &&
    classification.sources.every(publicSource) &&
    new Set(classification.sources).size === classification.sources.length &&
    (classification.sources.length > 0 ||
      (classification.primaryType === 'unknown' && classification.activities.length === 0)) &&
    (classification.source === undefined ||
      (publicSource(classification.source) &&
        classification.sources.includes(classification.source))) &&
    isoTimestamp(classification.checkedAt) &&
    typeof classification.notes === 'string' &&
    !!classification.notes.trim() &&
    (classification.candidateType === undefined ||
      (classification.primaryType === 'unknown' && knownPrimaryType(classification.candidateType)))
  );
}

/** Research order only. Classification never establishes admission or changes visibility. */
export function venueClassificationPriority(classification?: VenueClassification): number {
  if (!validVenueClassification(classification) || !classification) return 10;
  if (classification.primaryType === 'unknown') return 10;
  if (classification.primaryType === 'bar') return 0;
  if (classification.primaryType === 'restaurant-bar') return 1;
  // A hotel or activity venue can have a separately evidenced bar. Conversely,
  // weddings on a public restaurant's activity list do not demote its bar.
  if (
    classification.activities.includes('bar') &&
    ['restaurant', 'cafe', 'hotel', 'activity-venue', 'other'].includes(classification.primaryType)
  )
    return 2;
  return {
    restaurant: 3,
    cafe: 4,
    'activity-venue': 5,
    hotel: 6,
    'event-venue': 7,
    institution: 8,
    other: 9,
  }[classification.primaryType];
}
