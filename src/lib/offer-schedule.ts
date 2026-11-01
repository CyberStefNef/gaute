type TimeWindow = { start: number; end: number };
type Window = TimeWindow & { days?: number[] };
const days = ['sondag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lordag'];
const aliases = [
  ['sunday', 'sun', 'son'],
  ['monday', 'mon', 'man'],
  ['tuesday', 'tue', 'tisdag', 'tis', 'tir'],
  ['wednesday', 'wed', 'ons'],
  ['thursday', 'thu', 'tor'],
  ['friday', 'fri', 'fre'],
  ['saturday', 'sat', 'lor'],
].map(
  (words) =>
    new RegExp(
      '\\b(?:' +
        words.map((word, index) => (index ? word : word + 's?')).join('|') +
        ')(?=\\W|\\d|$)',
      'g',
    ),
);
const dayName = '(?:' + days.join('|') + ')(?:ar|er|e)?';
const daySet =
  '(?:' +
  dayName +
  '(?:\\.?\\s*[-–]\\s*' +
  dayName +
  ')?|vardagar|hverdager|hverdage|weekdays|helger?|weekends?|daily|every day|all days|alle dage[rn]?|alla dagar)';
const unsupportedRecurrence = new RegExp(
  '\\b(?:every|each)\\s+(?!(?:day|' +
    dayName +
    '|weekdays|weekends)(?=\\W|\\d|$))\\S+' +
    '|\\b(?:first|second|third|fourth|last)\\s+' +
    dayName +
    '|\\b(?:alternate|alternating|odd|even|selected)\\s+(?:weeks?|' +
    dayName +
    ')' +
    '|\\b(?:fortnight(?:ly)?|biweekly|monthly)\\b',
);
const unsupportedScheduleNegation = new RegExp(
  '\\b(?:not|no|ikke|inte|ej)\\s+(?:on\\s+)?' + daySet + '(?=\\W|\\d|$)',
);
const dayGroups = new RegExp(
  '\\b' + daySet + '(?:\\s*(?:,|&|and|og|och|/)\\s*' + daySet + ')*(?=\\W|\\d|$)',
  'g',
);
const ranges =
  /(?:kl\.?\s*|mellom\s*)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:[-–]|og)\s*(\d{1,2})(?:[:.](\d{2}))?/g;
const from = /(?:fran|fra|etter|efter|from|after)\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?/g;
const until =
  /(?:frem til|fram till?|for|till?|innan|before|until)\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?/g;

function namedDays(text: string) {
  const selected = new Set<number>();
  if (/vardagar|hverdager|hverdage|weekdays/.test(text))
    for (let day = 1; day <= 5; day++) selected.add(day);
  if (/\bhelger?\b|weekends?/.test(text)) {
    selected.add(0);
    selected.add(6);
  }
  if (/daily|every day|all days|alle dage[rn]?|alla dagar/.test(text))
    for (let day = 0; day < 7; day++) selected.add(day);
  for (const match of text.matchAll(
    new RegExp('(' + dayName + ')(?:\\.?\\s*[-–]\\s*(' + dayName + '))?', 'g'),
  )) {
    const start = days.findIndex((day) => match[1].startsWith(day));
    const end = match[2] ? days.findIndex((day) => match[2].startsWith(day)) : start;
    selected.add(start);
    for (let day = start; day !== end;) {
      day = (day + 1) % 7;
      selected.add(day);
    }
  }
  return [...selected];
}
function minutes(hour: string | undefined, minute: string | undefined, fallback: number) {
  return hour === undefined ? fallback : +hour * 60 + +(minute || 0);
}
function timeWindows(text: string): TimeWindow[] | null {
  // Validate the entire numeric token before the permissive extractor runs.
  // Otherwise 116–118, -1–18 and 16:000–18 can become valid substring clocks.
  for (const token of text.matchAll(/[+-]?\d+(?:[:.]\d+)?\s*(?:[-–]|og)\s*[+-]?\d+(?:[:.]\d+)?/g))
    if (!/^\d{1,2}(?:[:.]\d{2})?\s*(?:[-–]|og)\s*\d{1,2}(?:[:.]\d{2})?$/.test(token[0]))
      return null;
  for (const token of text.matchAll(
    /\b(?:fran|fra|etter|efter|from|after|frem til|fram till?|for|till?|innan|before|until)\s*(?:kl\.?\s*)?([+-]?\d+(?:[:.]\d+)?[a-z]*)/g,
  ))
    if (!/^\d{1,2}(?:[:.]\d{2})?$/.test(token[1])) return null;
  const matched = [...text.matchAll(ranges)];
  const starts = [...text.matchAll(from)],
    ends = [...text.matchAll(until)];
  if (starts.length > 1 || ends.length > 1) return null;
  // A range and an independent "from/until" window need separate clauses.
  // A redundant prefix such as "from 16–18" still describes just one range.
  if (
    matched.length &&
    [...starts, ...ends].some((qualifier) => {
      const clock = qualifier.index + qualifier[0].search(/\d/);
      return !matched.some(
        (range) => clock >= range.index && clock < range.index + range[0].length,
      );
    })
  )
    return null;
  // Once a clause contains a clock, every numeric token must belong to the
  // supported clock expression. In particular, a partial match must never
  // turn an invalid/unsupported second window into an ordinary price.
  const remainder = text.replace(ranges, ' ').replace(from, ' ').replace(until, ' ');
  if ((matched.length || starts.length || ends.length) && /\d/.test(remainder)) return null;
  if (/\d[:.]\d|\d\s+to\s+[+-]?\d/.test(remainder)) return null;
  const windows = matched.length
    ? matched.map((m) => ({ start: minutes(m[1], m[2], 0), end: minutes(m[3], m[4], 1440) }))
    : starts.length || ends.length
      ? [
          {
            start: minutes(starts[0]?.[1], starts[0]?.[2], 0),
            end: minutes(ends[0]?.[1], ends[0]?.[2], 1440),
          },
        ]
      : [];
  for (const m of [...matched, ...starts, ...ends])
    if (+(m[2] || 0) > 59 || +(m[4] || 0) > 59) return null;
  return windows.every(
    ({ start, end }) => start >= 0 && start < 1440 && end >= 0 && end <= 1440 && start !== end,
  )
    ? windows
    : null;
}

export function offerConditionText(condition: string) {
  let text = condition
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o');
  aliases.forEach((pattern, day) => {
    text = text.replace(pattern, days[day]);
  });
  return text;
}
export function hasOfferExceptions(condition: string) {
  return offerConditionText(condition)
    .split(/;|[.!?](?=\s|$)/)
    .some(
      (clause) =>
        /\b(?:except|exclud|undanta)[a-z]*\b|\b(?:unntatt|undtaget|bortsett|forutom)\b|\b(?:galler|gælder|gjelder)\s+(?:inte|ej|ikke)\b/.test(
          clause,
        ) &&
        /holidays?|helgdag|helligdag|roda dagar|football|\bmatch(?:es|[- ]?days?)?\b|\bevents?\b|sondag|mandag|tirsdag|onsdag|torsdag|fredag|lordag|closing|opening|service hours|\d{1,2}[:.]\d{2}|(?:from|after|before|until)\s*\d/.test(
          clause,
        ),
    );
}
export function unresolvedOfferApplicability(condition: string) {
  const text = offerConditionText(condition);
  return (
    /(?:price|tariff|condition|validity|eligibility|applicability|availability|service|hours|schedule)\s+(?:(?:is|are|remains)\s+)?(?:unconfirmed|unverified|unresolved|unknown|not (?:published|stated|confirmed))\b|(?:confirm|check)\s+(?:applicable\s+)?(?:(?:weekend|weekday|service|opening)\s+)?(?:hours|schedule|availability|applicability)\b/.test(
      text,
    ) ||
    // Weekly evaluation has no parity/month calendar, negation grammar,
    // twelve-hour clock or explicit foreign time-zone contract.
    unsupportedRecurrence.test(text) ||
    unsupportedScheduleNegation.test(text) ||
    /\b(?:not\s+(?:available|valid|applicable)|does not apply|unavailable)\b/.test(text) ||
    /\d\s*(?:a\.?m\.?|p\.?m\.?)(?=\W|$)|\b(?:utc|gmt|cet|cest|eet|eest|est|edt|pst|pdt)\b|\b(?:europe|america|asia|australia)\//.test(
      text,
    )
  );
}
/** Keep each weekday group with its own clock window, including split service. */
export function offerSchedule(text: string) {
  const clauses = text.split(';').flatMap((clause) => {
    const groups = [...clause.matchAll(dayGroups)];
    return (
      groups.length > 1
        ? groups.map((group, index) =>
            clause.slice(index ? group.index : 0, groups[index + 1]?.index),
          )
        : [clause]
    ).map((part) => ({
      days: [...part.matchAll(dayGroups)].length ? namedDays(part) : undefined,
      times: timeWindows(part),
      allDay: /all day|hele dagen|hela dagen|hele apningstiden|hela oppettiden/.test(part),
      part,
    }));
  });
  let unresolved = clauses.some((clause) => clause.times === null);
  // A day followed by an unparsed numeric qualifier is not an all-day offer.
  // This also covers bare clocks and unsupported separators ("Friday 16 to 18").
  if (clauses.some((clause) => clause.days && !clause.times?.length && /\d/.test(clause.part)))
    unresolved = true;
  const timed = clauses.filter((clause) => clause.times?.length);
  const dayOnly = clauses.filter(
    (clause) => clause.days && !clause.times?.length && !clause.allDay,
  );
  // A separate day-only qualifier can constrain a single shared clock window.
  const sharedDays =
    timed.length && timed.every((clause) => !clause.days)
      ? [...new Set(dayOnly.flatMap((clause) => clause.days!))]
      : [];
  if (timed.length && dayOnly.length && !sharedDays.length) unresolved = true;
  const promotion = /happy.?hour|lunch|frokost/.test(text);
  const windows: Window[] = clauses.flatMap((clause) => {
    if (clause.times?.length)
      return clause.times.map((window) => ({
        ...window,
        days: clause.days ?? (sharedDays.length ? sharedDays : undefined),
      }));
    if (sharedDays.length && dayOnly.includes(clause)) return [];
    if (clause.allDay || (clause.days && !promotion && !timed.length))
      return [{ start: 0, end: 1440, days: clause.days }];
    if (clause.days || /\d{1,2}[:.]\d{2}/.test(clause.part)) unresolved = true;
    return [];
  });
  if (promotion && !windows.length) unresolved = true;
  return { windows, unresolved };
}

export function scheduleApplies(
  schedule: ReturnType<typeof offerSchedule>,
  day: number,
  minute: number,
) {
  if (schedule.unresolved) return false;
  return schedule.windows.some((window) => {
    const overnight = window.end < window.start;
    const serviceDay = overnight && minute < window.end ? (day + 6) % 7 : day;
    return (
      (!window.days || window.days.includes(serviceDay)) &&
      (overnight
        ? minute >= window.start || minute < window.end
        : minute >= window.start && minute < window.end)
    );
  });
}
