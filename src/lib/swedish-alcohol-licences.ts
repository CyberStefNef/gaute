/** References to published Swedish municipal registers, separate from Norwegian licences.
 * Permanent permission does not establish current trading or unrestricted public access.
 */
export type SwedishAlcoholLicenceReference = {
  id: string;
  source: string;
  permitNumber?: string;
  registeredName: string;
  registeredAddress: string;
  municipalityCode: string;
  checkedAt: string;
  /** Only present when the authority publishes a register modification timestamp. */
  registerUpdatedAt?: string;
  permitType: 'permanent' | 'unspecified';
  audience: 'public' | 'closed-society' | 'public-and-closed-society';
  /** Literal published categories, omitted when the municipal field is blank. */
  permittedDrinks?: string;
  scope: 'venue' | 'premises' | 'component';
  matchBasis: 'name-and-address' | 'reviewed';
  /** Published licence terms, separate from ordinary venue opening hours. */
  servingTerms?: string;
  supportingSources?: string[];
  notes?: string;
};

/** An investigated gap is not a finding that the operator lacks permission. */
export type SwedishAlcoholReview = {
  status: 'unverified' | 'folk-beer-only';
  checkedAt: string;
  sources: string[];
  notes: string;
};

function publicSource(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function municipalSource(reference: SwedishAlcoholLicenceReference): boolean {
  if (reference.municipalityCode === '1480') {
    return (
      reference.source === 'https://catalog.goteborg.se/store/6/resource/49543' &&
      reference.permitType === 'permanent' &&
      !!reference.registerUpdatedAt
    );
  }
  const root =
    reference.municipalityCode === '1281'
      ? 'https://servering.lund.se/serveringstillstand'
      : reference.municipalityCode === '1280'
        ? 'https://restaurang.malmo.se/AlktWebbforms'
        : undefined;
  if (root) return reference.source === root + '/Restaurants/Show/' + reference.id;
  // Future municipalities arrive with server-published city metadata. Validate
  // their reference shape here; publication verifies the municipal source. A
  // reference cannot reuse another municipality's known register endpoint.
  if (!publicSource(reference.source)) return false;
  const host = new URL(reference.source).hostname;
  return !['catalog.goteborg.se', 'servering.lund.se', 'restaurang.malmo.se'].includes(host);
}

export function validSwedishAlcoholReview(
  value: unknown,
): value is SwedishAlcoholReview | undefined {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const review = value as SwedishAlcoholReview;
  return (
    ['unverified', 'folk-beer-only'].includes(review.status) &&
    typeof review.checkedAt === 'string' &&
    Number.isFinite(Date.parse(review.checkedAt)) &&
    typeof review.notes === 'string' &&
    !!review.notes.trim() &&
    Array.isArray(review.sources) &&
    review.sources.length > 0 &&
    review.sources.every(publicSource)
  );
}

export function validSwedishAlcoholLicences(
  value: unknown,
): value is SwedishAlcoholLicenceReference[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((reference: SwedishAlcoholLicenceReference) => {
    if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false;
    if (typeof reference.id !== 'string' || !/^\d+$/.test(reference.id) || ids.has(reference.id))
      return false;
    ids.add(reference.id);
    return (
      typeof reference.municipalityCode === 'string' &&
      /^\d{4}$/.test(reference.municipalityCode) &&
      municipalSource(reference) &&
      (reference.permitNumber === undefined ||
        (typeof reference.permitNumber === 'string' && /^\d{8}$/.test(reference.permitNumber))) &&
      ['registeredName', 'registeredAddress'].every(
        (key) =>
          typeof reference[key as keyof SwedishAlcoholLicenceReference] === 'string' &&
          !!(reference[key as keyof SwedishAlcoholLicenceReference] as string).trim(),
      ) &&
      (reference.permittedDrinks === undefined ||
        (typeof reference.permittedDrinks === 'string' && !!reference.permittedDrinks.trim())) &&
      typeof reference.checkedAt === 'string' &&
      Number.isFinite(Date.parse(reference.checkedAt)) &&
      (reference.registerUpdatedAt === undefined ||
        (typeof reference.registerUpdatedAt === 'string' &&
          Number.isFinite(Date.parse(reference.registerUpdatedAt)) &&
          Date.parse(reference.registerUpdatedAt) <= Date.parse(reference.checkedAt))) &&
      ['permanent', 'unspecified'].includes(reference.permitType) &&
      ['public', 'closed-society', 'public-and-closed-society'].includes(reference.audience) &&
      ['venue', 'premises', 'component'].includes(reference.scope) &&
      ['name-and-address', 'reviewed'].includes(reference.matchBasis) &&
      (reference.notes === undefined || typeof reference.notes === 'string') &&
      (reference.servingTerms === undefined ||
        (typeof reference.servingTerms === 'string' && !!reference.servingTerms.trim())) &&
      (reference.supportingSources === undefined ||
        (Array.isArray(reference.supportingSources) &&
          reference.supportingSources.every(publicSource)))
    );
  });
}
