/** A register reference identifies a licence, not current operation, admission or prices. */
export type AlcoholLicenceReference = {
  id: string;
  source: string;
  registeredName: string;
  registeredAddress: string;
  municipalityCode: string;
  checkedAt: string;
  validFrom?: string;
  validUntil?: string;
  alcoholGroups: (1 | 2 | 3)[];
  matchBasis: 'name-and-address' | 'reviewed';
  registerStatus?: 'current' | 'historical';
  /** Component references cover only the named tenant or vessel in a composite listing. */
  scope?: 'venue' | 'premises' | 'component';
  supportingSources?: string[];
  notes?: string;
};

export function validAlcoholLicences(
  value: unknown,
): value is AlcoholLicenceReference[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((reference: AlcoholLicenceReference) => {
    if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false;
    if (typeof reference.id !== 'string' || !/^\d+$/.test(reference.id) || ids.has(reference.id))
      return false;
    ids.add(reference.id);
    return (
      reference.source === `https://tbr.helsedirektoratet.no/tillatelse/${reference.id}` &&
      typeof reference.registeredName === 'string' &&
      !!reference.registeredName.trim() &&
      typeof reference.registeredAddress === 'string' &&
      !!reference.registeredAddress.trim() &&
      typeof reference.municipalityCode === 'string' &&
      /^\d{4}$/.test(reference.municipalityCode) &&
      typeof reference.checkedAt === 'string' &&
      Number.isFinite(Date.parse(reference.checkedAt)) &&
      [reference.validFrom, reference.validUntil].every(
        (date) =>
          date === undefined ||
          (typeof date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(date) &&
            Number.isFinite(Date.parse(date)) &&
            new Date(date).toISOString().slice(0, 10) === date),
      ) &&
      (!reference.validFrom ||
        !reference.validUntil ||
        reference.validFrom <= reference.validUntil) &&
      Array.isArray(reference.alcoholGroups) &&
      reference.alcoholGroups.every((group) => [1, 2, 3].includes(group)) &&
      new Set(reference.alcoholGroups).size === reference.alcoholGroups.length &&
      ['name-and-address', 'reviewed'].includes(reference.matchBasis) &&
      (reference.registerStatus === undefined ||
        ['current', 'historical'].includes(reference.registerStatus)) &&
      (reference.scope === undefined ||
        ['venue', 'premises', 'component'].includes(reference.scope)) &&
      (reference.supportingSources === undefined ||
        (Array.isArray(reference.supportingSources) &&
          reference.supportingSources.every((source) => {
            if (typeof source !== 'string') return false;
            try {
              const url = new URL(source);
              return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
            } catch {
              return false;
            }
          }))) &&
      (reference.notes === undefined || typeof reference.notes === 'string')
    );
  });
}
