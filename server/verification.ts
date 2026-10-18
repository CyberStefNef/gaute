import { createHash } from 'node:crypto';
import { db } from './db';
import type { Venue } from '../src/lib/domain';

export type VerificationSource = {
  url: string;
  kind: 'official' | 'listing' | 'osm' | 'guide';
  status: 'checked' | 'unreachable' | 'no-data';
  notes?: string;
};
export type VerificationEntry = {
  venueId: string;
  name: string;
  checkedAt: string;
  sources: VerificationSource[];
  openingHours?: Venue['openingHours'];
  corrections?: {
    name?: string;
    address?: string;
    website?: string;
    latitude?: number;
    longitude?: number;
  };
  correctionSource?: string;
  notices?: { text: string; source: string }[];
  operation?: {
    status: 'active' | 'closed' | 'replaced' | 'seasonal' | 'event-only';
    source: string;
    notes: string;
  };
  notes?: string;
};
export type VerificationFile = {
  observedAt: string;
  scope: string[];
  entries: VerificationEntry[];
};
const validUrl = (url: string) => {
  try {
    return ['https:', 'http:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};
const validDate = (date: string) => typeof date === 'string' && Number.isFinite(Date.parse(date));

// Every field retains its source; guide refreshes cannot overwrite reviewed facts.
export function importVerification(input: VerificationFile) {
  if (!validDate(input.observedAt) || !Array.isArray(input.scope) || !Array.isArray(input.entries))
    throw new Error('Invalid verification file');
  const scope = new Set(input.scope),
    seen = new Set<string>();
  let checks = 0,
    hours = 0,
    corrections = 0,
    operations = 0;
  const putCheck = db.prepare('INSERT OR REPLACE INTO venue_checks VALUES(?,?,?,?,?,?)');
  const putFact = db.prepare(
    `INSERT INTO venue_facts VALUES(?,?,?,?,?,?,?) ON CONFLICT(venue_id,field,source) DO UPDATE SET value=excluded.value,source_kind=excluded.source_kind,checked_at=excluded.checked_at,notes=excluded.notes WHERE julianday(excluded.checked_at)>=julianday(venue_facts.checked_at)`,
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const entry of input.entries) {
      if (
        !scope.has(entry.venueId) ||
        seen.has(entry.venueId) ||
        !db.prepare('SELECT 1 FROM venues WHERE id=?').get(entry.venueId) ||
        !validDate(entry.checkedAt) ||
        !Array.isArray(entry.sources)
      )
        throw new Error('Invalid or duplicate verification venue: ' + entry.venueId);
      seen.add(entry.venueId);
      for (const source of entry.sources) {
        if (
          !validUrl(source.url) ||
          !['official', 'listing', 'osm', 'guide'].includes(source.kind) ||
          !['checked', 'unreachable', 'no-data'].includes(source.status)
        )
          throw new Error('Invalid verification source for ' + entry.venueId);
        putCheck.run(
          entry.venueId,
          source.url,
          source.kind,
          entry.checkedAt,
          source.status,
          [source.notes, entry.notes].filter(Boolean).join('\n'),
        );
        checks++;
      }
      const opening = entry.openingHours;
      if (opening) {
        if (
          !opening.text?.trim() ||
          opening.text.length > 4000 ||
          !validDate(opening.checkedAt) ||
          !['official', 'listing', 'osm'].includes(opening.sourceKind) ||
          !entry.sources.some(
            (s) =>
              s.url === opening.source && s.kind === opening.sourceKind && s.status === 'checked',
          )
        )
          throw new Error('Opening hours lack checked supporting source: ' + entry.venueId);
        putFact.run(
          entry.venueId,
          'openingHours',
          JSON.stringify(opening.text.trim()),
          opening.source,
          opening.sourceKind,
          opening.checkedAt,
          opening.notes || '',
        );
        hours++;
      }
      if (entry.operation) {
        const operation = entry.operation,
          source = entry.sources.find(
            (s) => s.url === operation.source && s.kind !== 'guide' && s.status === 'checked',
          );
        if (
          !['active', 'closed', 'replaced', 'seasonal', 'event-only'].includes(operation.status) ||
          !operation.notes?.trim() ||
          operation.notes.length > 2000 ||
          !source
        )
          throw new Error('Operating status lacks checked source: ' + entry.venueId);
        putFact.run(
          entry.venueId,
          'operation',
          JSON.stringify(operation.status),
          source.url,
          source.kind,
          entry.checkedAt,
          operation.notes.trim(),
        );
        operations++;
      }
      const notices = new Map<string, { kind: string; texts: string[] }>();
      for (const notice of entry.notices || []) {
        const source = entry.sources.find(
          (s) => s.url === notice.source && s.kind !== 'guide' && s.status === 'checked',
        );
        if (!notice.text?.trim() || notice.text.length > 2000 || !source)
          throw new Error('Notice lacks checked source: ' + entry.venueId);
        const group = notices.get(source.url) || { kind: source.kind, texts: [] };
        if (!group.texts.includes(notice.text.trim())) group.texts.push(notice.text.trim());
        notices.set(source.url, group);
      }
      for (const [source, notice] of notices)
        putFact.run(
          entry.venueId,
          'notice',
          JSON.stringify(notice.texts.join('\n\n')),
          source,
          notice.kind,
          entry.checkedAt,
          entry.notes || '',
        );
      if (entry.corrections && Object.keys(entry.corrections).length) {
        const source = entry.sources.find(
          (s) =>
            s.status === 'checked' &&
            s.kind !== 'guide' &&
            (!entry.correctionSource || s.url === entry.correctionSource),
        );
        if (!source) throw new Error('Corrections lack checked source: ' + entry.venueId);
        for (const [field, value] of Object.entries(entry.corrections)) {
          if (!['name', 'address', 'website', 'latitude', 'longitude'].includes(field))
            throw new Error('Invalid corrected field: ' + field);
          if (field === 'latitude' || field === 'longitude') {
            if (
              typeof value !== 'number' ||
              !Number.isFinite(value) ||
              (field === 'latitude'
                ? value < 59.75 || value > 60.25
                : value < 10.35 || value > 11.15)
            )
              throw new Error('Correction outside Oslo: ' + entry.venueId);
          } else if (
            typeof value !== 'string' ||
            !value.trim() ||
            (field === 'website' && !validUrl(value))
          )
            throw new Error('Invalid correction: ' + entry.venueId);
          putFact.run(
            entry.venueId,
            field,
            JSON.stringify(value),
            source.url,
            source.kind,
            entry.checkedAt,
            entry.notes || '',
          );
          corrections++;
        }
      }
    }
    if (seen.size !== scope.size) throw new Error('Missing scoped verification entries');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return {
    venues: seen.size,
    checks,
    hours,
    corrections,
    operations,
    digest: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
  };
}
