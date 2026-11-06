import { offerConditionText, offerSchedule } from './offer-schedule';

/**
 * Offer conditions are free-text research notes in four languages, often with
 * sourcing detail meant for auditors. People see only the facts that change
 * whether they can get this price: how it is served and when it applies.
 */
export type OfferTerms = {
  serving?: 'Draught' | 'Bottle' | 'Can' | 'Bottle or can' | 'Taster' | 'Takeaway';
  happyHour: boolean;
  /** Members, students or a loyalty programme only. */
  membership: boolean;
  /** Weekdays as 0 = Sunday … 6 = Saturday; absent when every day applies. */
  days?: number[];
  /** Minutes after midnight; absent when the whole day applies. */
  window?: { start: number; end: number };
  /** Times or days are mentioned but cannot be summarised reliably. */
  limitedHours: boolean;
};

const draught = /\b(?:draught|draft|on tap|fat(?:øl|öl)?|fad(?:øl)?|tapp?ad?)\b/i;
const bottle = /\b(?:bottles?|bottled|flaske(?:øl)?|flask(?:a|or|öl)|flasker)\b/i;
// "Availability can change" is a verb, not a container.
const can =
  /\b(?:cans?(?!\s+(?:be|change|vary|differ|apply|only|still|also|not)\b)|canned|boks(?:er)?|burk(?:ar)?|dåser?)\b/i;
const taster = /\b(?:tasters?|smakebit|smagsprøve|provsmak)\b/i;
// The same evidence price-display uses to prefer an ordinary price over a member quote.
export const membership = /student|medlem|members?|loyalty|nightpay|vennepris/i;
const takeaway = /\btake-?away|\btil å ta med\b|\bavhämtning\b/i;
// "Draught format not explicitly labelled" must not read as "Draught".
const servingUnknown =
  /(?:format|packag\w*|dispensing|draught|bottle|can)[^;.]{0,30}\b(?:not (?:explicitly )?(?:labell?ed|stated|specified|confirmed)|unspecified|unconfirmed|unknown)|\b(?:unspecified|unknown) (?:serving |dispensing )?(?:format|packaging)|format not specified|bottle\/can distinction unspecified/i;
// Only a clock, weekday or promotion is evidence of limited hours; years,
// prices and volumes also leave the schedule parser unresolved.
const scheduleEvidence =
  /\d{1,2}[:.]\d{2}|\bkl\.?\s?\d|after.?work|\blunch|frokost|\b(?:sondag|mandag|tirsdag|onsdag|torsdag|fredag|lordag)\b|vardagar|hverdag|weekdays?|weekends?|\bhelger?\b/;

export function offerTerms(condition: string): OfferTerms {
  const raw = condition ?? '';
  const terms: OfferTerms = {
    happyHour: /(?<!non[- ]?|not (?:a )?)happy.?hour/i.test(raw),
    membership: membership.test(raw),
    limitedHours: false,
  };
  if (servingUnknown.test(raw)) terms.serving = undefined;
  else if (takeaway.test(raw)) terms.serving = 'Takeaway';
  else if (taster.test(raw)) terms.serving = 'Taster';
  else if (bottle.test(raw) && can.test(raw)) terms.serving = 'Bottle or can';
  else if (bottle.test(raw)) terms.serving = 'Bottle';
  else if (can.test(raw)) terms.serving = 'Can';
  else if (draught.test(raw)) terms.serving = 'Draught';

  const schedule = offerSchedule(offerConditionText(raw));
  const windows = schedule.windows;
  if (schedule.unresolved) {
    terms.limitedHours = terms.happyHour || scheduleEvidence.test(offerConditionText(raw));
    return terms;
  }
  if (windows.length > 1) {
    // Split service or different hours per day: one short label cannot say it.
    const sameDays = windows.every((w) => sameSet(w.days, windows[0].days));
    if (!sameDays || windows.some((w) => w.start !== 0 || w.end !== 1440))
      terms.limitedHours = true;
    else terms.days = partialDays(windows[0].days);
    return terms;
  }
  const only = windows[0];
  if (!only) return terms;
  terms.days = partialDays(only.days);
  if (only.start !== 0 || only.end !== 1440) terms.window = { start: only.start, end: only.end };
  return terms;
}

function partialDays(days: number[] | undefined) {
  if (!days) return undefined;
  const unique = [...new Set(days)].sort((a, b) => a - b);
  return unique.length === 7 ? undefined : unique;
}

function sameSet(a: number[] | undefined, b: number[] | undefined) {
  if (!a || !b) return a === b;
  const left = new Set(a);
  return left.size === new Set(b).size && b.every((day) => left.has(day));
}

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

function dayNames(days: number[], locale: string) {
  if (days.length === 5 && [1, 2, 3, 4, 5].every((day) => days.includes(day))) return 'Weekdays';
  if (days.length === 2 && days.includes(0) && days.includes(6)) return 'Weekends';
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  // 4 January 2026 is a Sunday; weekday 0 = Sunday matches the schedule parser.
  // Start the week on Monday as people in the supported countries read it.
  const name = (day: number) => format.format(new Date(Date.UTC(2026, 0, 4 + day)));
  const order = [...days].map((day) => (day + 6) % 7).sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const index of order) {
    const run = runs.at(-1);
    if (run && index === run.at(-1)! + 1) run.push(index);
    else runs.push([index]);
  }
  // Three or more consecutive days read as a range, as the source menus write them.
  return runs
    .flatMap((run) =>
      run.length >= 3
        ? [`${name((run[0] + 1) % 7)}–${name((run.at(-1)! + 1) % 7)}`]
        : run.map((index) => name((index + 1) % 7)),
    )
    .join(', ');
}

/** One short line in the app's language, or '' for an ordinary all-day price. */
export function offerTermsLabel(
  condition: string,
  t: (text: string, values?: Record<string, string>) => string,
  locale: string,
) {
  const terms = offerTerms(condition);
  const parts: string[] = [];
  if (terms.serving) parts.push(t(terms.serving));
  if (terms.membership) parts.push(t('Membership price'));
  if (terms.happyHour) parts.push(t('Happy hour'));
  if (terms.days) {
    const names = dayNames(terms.days, locale);
    const days = names === 'Weekdays' || names === 'Weekends' ? t(names) : names;
    // Without a time, a bare day name reads as a heading rather than a restriction.
    parts.push(terms.window ? days : t('%{days} only', { days }));
  }
  if (terms.window) {
    const { start, end } = terms.window;
    parts.push(
      start === 0
        ? t('Until %{time}', { time: clock(end) })
        : end === 1440
          ? t('From %{time}', { time: clock(start) })
          : `${clock(start)}–${clock(end)}`,
    );
  }
  if (terms.limitedHours) parts.push(t('Limited hours'));
  return parts.join(' · ');
}

const english = (text: string, values: Record<string, string> = {}) =>
  text.replace(/%\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
/** The same summary in English for public pages and API fields. */
export const offerTermsText = (condition: string) => offerTermsLabel(condition, english, 'en');
