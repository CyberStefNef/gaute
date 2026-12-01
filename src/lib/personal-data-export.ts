export const exportSections = [
  'profile',
  'privacy',
  'visits',
  'places',
  'friendships-left',
  'friendships-right',
  'blocks',
  'mutes',
  'friend-invitations',
  'owned-events',
  'event-responses',
  'groups',
  'reports',
  'data-requests',
  'calendar',
  'private-sync',
  'devices',
  'notification-preferences',
  'community-consent',
  'community-contributions',
  'evening-shares',
  'achievements',
  'achievement-links',
  'open-evenings',
  'join-requests',
  'cheers-given',
  'cheers-received',
] as const;
export type ExportSection = (typeof exportSections)[number];

type ExportPage = { page: unknown[]; isDone: boolean; continueCursor: string; settings?: unknown };
export async function collectPersonalExport(
  read: (section: ExportSection, cursor: string | null) => Promise<ExportPage>,
  local: unknown,
  progress: (section: ExportSection, records: number) => void,
) {
  const sections: Record<string, { records: unknown[]; settings?: unknown }> = {};
  let size = new TextEncoder().encode(JSON.stringify(local)).byteLength,
    records = 0;
  if (size > 50 * 1024 * 1024)
    throw Error(
      'Local data exceeds the export limit. Request your data through authenticated support.',
    );
  for (const section of exportSections) {
    const output: { records: unknown[]; settings?: unknown } = { records: [] };
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (;;) {
      const page = await read(section, cursor);
      size += new TextEncoder().encode(JSON.stringify(page)).byteLength;
      if (size > 50 * 1024 * 1024)
        throw Error(
          'This export exceeds the device limit. Request your data through authenticated support. No partial export was saved.',
        );
      output.records.push(...page.page);
      records += page.page.length;
      if (page.settings !== undefined) output.settings = page.settings;
      progress(section, records);
      if (page.isDone) break;
      if (!page.continueCursor || seen.has(page.continueCursor))
        throw Error('Export pagination stopped. No partial export was saved.');
      cursor = page.continueCursor;
      seen.add(cursor);
    }
    sections[section] = output;
  }
  return JSON.stringify(
    {
      format: 'Gaute personal data',
      version: 1,
      generatedAt: new Date().toISOString(),
      notice:
        'Data access export. No credentials or identity restore/import. Each page reflects current data when read.',
      sections,
      local,
    },
    null,
    2,
  );
}
