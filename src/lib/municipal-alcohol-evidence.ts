/** Municipal records remain distinct from national-register licence identities.
 * A journal entry identifies a decision; it does not verify its unpublished terms.
 */
export type MunicipalAlcoholEvidence = {
  id: string;
  source: string;
  evidenceKind: 'grant-decision' | 'decision-journal';
  registeredName: string;
  venueAddress: string;
  holderName: string;
  holderOrganisationNumber: string;
  municipalityCode: string;
  recordDate: string;
  checkedAt: string;
  validUntil?: string;
  scope: 'venue' | 'premises';
  supportingSources: string[];
  notes: string;
};

function calendarDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

function publicUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

function officialRecord(value: unknown): boolean {
  const url = publicUrl(value);
  if (!url) return false;
  return (
    (url.hostname === 'einnsyn.no' &&
      url.pathname === '/saksmappe' &&
      !!url.searchParams.get('id') &&
      !!url.searchParams.get('jid')) ||
    (url.hostname === 'alesund.kommune.no' &&
      url.pathname === '/innsyn/sok-og-postliste/' &&
      /^#\/details\/a-[^/]+\/d-[^/]+$/.test(url.hash)) ||
    (url.hostname === 'innsynpluss.onacos.no' &&
      url.pathname === '/baerum/postliste/' &&
      /^#\/details\/a-[^/]+\/d-[^/]+$/.test(url.hash))
  );
}

export function validMunicipalAlcoholEvidence(
  value: unknown,
): value is MunicipalAlcoholEvidence[] | undefined {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((record: MunicipalAlcoholEvidence) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
    if (
      typeof record.id !== 'string' ||
      !/^\d{4}\/\d+(?:-\d+)?$/.test(record.id) ||
      ids.has(record.id)
    )
      return false;
    ids.add(record.id);
    return (
      officialRecord(record.source) &&
      ['registeredName', 'venueAddress', 'holderName', 'notes'].every(
        (key) =>
          typeof record[key as keyof MunicipalAlcoholEvidence] === 'string' &&
          !!(record[key as keyof MunicipalAlcoholEvidence] as string).trim(),
      ) &&
      typeof record.holderOrganisationNumber === 'string' &&
      /^\d{9}$/.test(record.holderOrganisationNumber) &&
      typeof record.municipalityCode === 'string' &&
      /^\d{4}$/.test(record.municipalityCode) &&
      calendarDate(record.recordDate) &&
      typeof record.checkedAt === 'string' &&
      Number.isFinite(Date.parse(record.checkedAt)) &&
      record.recordDate <= record.checkedAt.slice(0, 10) &&
      (record.evidenceKind === 'grant-decision'
        ? calendarDate(record.validUntil) && record.recordDate <= record.validUntil
        : record.evidenceKind === 'decision-journal' && record.validUntil === undefined) &&
      ['venue', 'premises'].includes(record.scope) &&
      Array.isArray(record.supportingSources) &&
      record.supportingSources.length > 0 &&
      record.supportingSources.every((source) => !!publicUrl(source))
    );
  });
}
