import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { eventCivilInput, eventWhen } from '../src/lib/event-time';
import { resolveSocialNight } from '../src/lib/social-night';
import { eventMonthDays, eventTimeChoices, shiftEventDate } from '../src/lib/event-schedule';
import { createTranslator } from '../src/lib/i18n';
import { calendarDays } from '../src/lib/plan-calendar';
import { meetingPlaceMatches } from '../src/lib/meeting-place';
import type { Venue } from '../src/lib/domain';

type Node = { type: string; props: any };
function nodes(value: any): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  return value && typeof value === 'object' && value.props
    ? [value, ...nodes(value.props.children)]
    : [];
}
function label(node: Node): string {
  function text(value: any): string {
    return Array.isArray(value)
      ? value.map(text).join('')
      : value?.props
        ? text(value.props.children)
        : typeof value === 'string'
          ? value
          : '';
  }
  return text(node);
}
function harness(file: string, name: string, props: any, ghostMode = 'off') {
  const states: any[] = [];
  let index = 0;
  const jsx = (type: string, props: any) => ({ type, props });
  const api = { social: { friends: 'friends', ghost: 'ghost' } };
  const mocks: Record<string, any> = {
    '@/lib/catalogue-provider': {
      useCatalogueData: () => mocks['@/lib/store'].useStore().catalogue,
    },
    react: {
      useState: (initial: any) => {
        const key = index++;
        if (!(key in states)) states[key] = typeof initial === 'function' ? initial() : initial;
        return [
          states[key],
          (value: any) => {
            states[key] = typeof value === 'function' ? value(states[key]) : value;
          },
        ];
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', FlatList: 'FlatList', Modal: 'Modal' },
    'expo-localization': { useCalendars: () => [{ firstWeekday: 2 }] },
    '@/lib/plan-calendar': { calendarDays },
    'lucide-react-native': {},
    '@/lib/language': { useTranslation: () => createTranslator('en') },
    '@/lib/social-context': {
      useSocial: () => ({ backend: { mutation: async () => {} } }),
      useSocialQuery: (query: string) => ({
        data: query === 'ghost' ? { mode: ghostMode } : [{ id: 'friend', displayName: 'Maja' }],
      }),
    },
    '@/lib/event-time': { eventCivilInput, eventWhen },
    '@/lib/social-night': { resolveSocialNight },
    '@/lib/event-schedule': { eventMonthDays, eventTimeChoices, shiftEventDate },
    '../../convex/_generated/api': { api },
    './event-schedule': { EventSchedule: 'EventSchedule' },
    './meeting-place-input': { MeetingPlaceInput: 'MeetingPlaceInput' },
    '@/lib/meeting-place': { meetingPlaceMatches },
    '@/lib/cities': { cityForVenue: () => ({ name: 'Oslo' }) },
    '@/lib/store': {
      useStore: (select = (state: unknown) => state) =>
        select({
          catalogue: {
            venues: [
              {
                id: 'sip',
                name: 'SIP Oslo',
                address: 'Storgata',
                city: 'oslo',
                latitude: null,
                longitude: null,
                offers: [],
              },
            ],
          },
          showRestrictedVenues: false,
        }),
    },
    './ui/multi-select': { MultiSelect: 'MultiSelect' },
    './ui/calendar': { Calendar: 'Calendar' },
    './button': { Button: 'Button' },
    './text': { Text: 'Text' },
    './icon': { Icon: 'Icon' },
    './ui/card': { Card: 'Card' },
    './ui/text': { Text: 'Text' },
    './ui/input': { Input: 'Input' },
    './ui/label': { Label: 'Label' },
    './ui/button': { Button: 'Button' },
    './ui/icon': { Icon: 'Icon' },
    './ui/safe-area': { ModalSafeAreaProvider: 'Provider', SafeAreaView: 'SafeAreaView' },
  };
  const code = transformSync(readFileSync(file, 'utf8'), {
    loader: 'tsx',
    jsx: 'automatic',
    format: 'cjs',
  }).code;
  const module = { exports: {} as Record<string, (props: any) => Node> };
  new Function('require', 'module', 'exports', code)(
    (key: string) => {
      assert.ok(key in mocks, key);
      return mocks[key];
    },
    module,
    module.exports,
  );
  const render = () => {
    index = 0;
    return nodes(module.exports[name](props));
  };
  const button = (text: string) => {
    const result = render().find((node) => node.type === 'Button' && label(node) === text);
    assert.ok(result, text);
    return result;
  };
  return { render, button };
}
function form(initial?: any, mode = 'off') {
  const calls: any[] = [];
  const h = harness(
    'src/components/event-form.tsx',
    'EventForm',
    {
      initial,
      chooseFriends: true,
      submitLabel: 'Save changes',
      busy: false,
      submit: async (...args: any[]) => {
        calls.push(args);
      },
    },
    mode,
  );
  return { ...h, calls };
}

test('a new plan needs no typed title, date format, timezone or duration', () => {
  const h = form();
  assert.deepEqual(
    h
      .render()
      .filter((n) => n.type === 'Input')
      .map((n) => n.props.accessibilityLabel),
    ['Event title'],
  );
  h.button('Create plan').props.onPress();
  assert.equal(h.calls.length, 1);
  const input = h.calls[0][0];
  assert.equal(input.title, 'Beer with friends');
  assert.equal(input.when.kind, 'date');
  assert.deepEqual(h.calls[0].slice(1), [[], false, false]);
  assert.equal(h.render().filter((n) => n.type === 'MeetingPlaceInput').length, 1);
  assert.ok(!h.render().some((n) => label(n).includes('You can share an invite link next.')));
});

test('editing keeps the saved foreign timezone, exact time, duration, occurrence and venue', () => {
  const initial = {
    title: 'Friday',
    note: 'Upstairs',
    place: 'SIP',
    venueId: 'sip',
    when: eventWhen('2026-10-25', '02:37', 'Europe/Oslo', 3.5, 'later'),
  };
  const h = form(initial);
  h.button('Create plan').props.onPress();
  assert.deepEqual(h.calls[0][0], initial);
});

test('schedule selection keeps DST validation and does not silently guess repeated times', () => {
  const h = form();
  const schedule = h.render().find((n) => n.type === 'EventSchedule')!;
  schedule.props.onChange('2026-10-25', '02:30');
  // Use a saved Oslo zone, independently of the runner/device zone.
  const oslo = form({ title: '', note: '', when: eventWhen('2026-10-24', '', 'Europe/Oslo') });
  oslo
    .render()
    .find((n) => n.type === 'EventSchedule')!
    .props.onChange('2026-10-25', '02:30');
  oslo.button('Create plan').props.onPress();
  assert.equal(oslo.calls.length, 0);
  oslo.button('Second occurrence').props.onPress();
  oslo.button('Create plan').props.onPress();
  assert.deepEqual(
    oslo.calls[0][0].when,
    eventWhen('2026-10-25', '02:30', 'Europe/Oslo', 2, 'later'),
  );
});

test('friend selection and the explicit Ghost exception remain required for disclosure', () => {
  const h = form(undefined, 'tonight');
  assert.equal(h.button('Create plan').props.disabled, true);
  h.render()
    .find((n) => n.type === 'MultiSelect')!
    .props.onChange(['friend']);
  assert.equal(h.button('Send invitation').props.disabled, true);
  const consent = h
    .render()
    .find((n) => n.type === 'Button' && label(n).startsWith('Ghost mode is on.'))!;
  consent.props.onPress();
  assert.equal(h.button('Send invitation').props.disabled, false);
  h.button('Send invitation').props.onPress();
  assert.deepEqual(h.calls[0].slice(1), [['friend'], true, false]);
});

test('date picker navigation selects a valid localized date and time can be cleared', () => {
  const calls: string[][] = [];
  const props = {
    date: '2026-12-31',
    time: '19:07',
    timeZone: 'Europe/Oslo',
    onChange: (...args: string[]) => calls.push(args),
  };
  const h = harness('src/components/event-schedule.tsx', 'EventSchedule', props);
  h.render()
    .find((n) => n.props.accessibilityLabel === 'Choose date')!
    .props.onPress();
  let calendar = h.render().find((n) => n.type === 'Calendar')!;
  const grid = harness('src/components/ui/calendar.tsx', 'Calendar', calendar.props);
  grid
    .render()
    .find((n) => n.props.accessibilityLabel === 'Next month')!
    .props.onPress();
  calendar = h.render().find((n) => n.type === 'Calendar')!;
  const nextGrid = harness('src/components/ui/calendar.tsx', 'Calendar', calendar.props);
  const day = nextGrid
    .render()
    .find((n) => n.props.accessibilityLabel === 'Friday, 1 January 2027')!;
  assert.ok(day);
  day.props.onPress();
  assert.deepEqual(calls.pop(), ['2027-01-01', '19:07']);
  h.render()
    .find((n) => n.props.accessibilityLabel === 'Change time: 19:07')!
    .props.onPress();
  const list = h.render().find((n) => n.type === 'FlatList')!;
  assert.ok(list.props.data.includes('19:07'));
  list.props.renderItem({ item: '20:15' }).props.onPress();
  assert.deepEqual(calls.pop(), ['2026-12-31', '20:15']);
  h.render()
    .find((n) => n.props.accessibilityLabel === 'Change time: 19:07')!
    .props.onPress();
  h.button('Time to be decided').props.onPress();
  assert.deepEqual(calls.pop(), ['2026-12-31', '']);
});

test('civil calendar arithmetic handles leap days and year changes without device-zone shifts', () => {
  assert.equal(shiftEventDate('2028-02-28', 1), '2028-02-29');
  assert.equal(shiftEventDate('2026-12-31', 1), '2027-01-01');
  const days = eventMonthDays('2028-02');
  assert.equal(days.length, 42);
  assert.equal(new Date(days[0] + 'T12:00Z').getUTCDay(), 1);
  assert.ok(days.includes('2028-02-29'));
  assert.equal(new Set(days).size, 42);
});

test('meeting place is visible and bar selection is cleared when replaced by a typed place', () => {
  const h = form();
  h.render()
    .find((n) => n.type === 'MeetingPlaceInput')!
    .props.onChange('SIP Oslo', 'sip');
  h.button('Create plan').props.onPress();
  assert.equal(h.calls[0][0].venueId, 'sip');
  h.render()
    .find((n) => n.type === 'MeetingPlaceInput')!
    .props.onChange('Outside the station');
  h.button('Create plan').props.onPress();
  assert.equal(h.calls[1][0].place, 'Outside the station');
  assert.equal(h.calls[1][0].venueId, undefined);
});

test('the actual place field searches bars, selects an identity and allows plain text instead', () => {
  const props = {
    value: '',
    venueId: undefined as string | undefined,
    onChange: (value: string, venueId?: string) => {
      props.value = value;
      props.venueId = venueId;
    },
  };
  const h = harness('src/components/meeting-place-input.tsx', 'MeetingPlaceInput', props);
  h.render()
    .find((n) => n.type === 'Input')!
    .props.onChangeText('SIP');
  h.render()
    .find((n) => n.props.accessibilityLabel === 'Choose SIP Oslo, Oslo')!
    .props.onPress();
  assert.equal(props.value, 'SIP Oslo');
  assert.equal(props.venueId, 'sip');
  h.render()
    .find((n) => n.type === 'Input')!
    .props.onChangeText('Park entrance');
  assert.equal(props.venueId, undefined);
  assert.equal(props.value, 'Park entrance');
});

test('bar search respects restricted-place visibility and bounds inline results', () => {
  const venues = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    name: 'Bar ' + i,
    address: 'Storgata',
    city: 'oslo',
    latitude: null,
    longitude: null,
    offers: [],
  })) as Venue[];
  const hidden = {
    ...venues[0],
    id: 'hidden',
    name: 'Members bar',
    access: {
      type: 'members-and-guests',
      source: 'https://example.com',
      checkedAt: '2026-10-26',
      notes: '',
    },
  } as Venue;
  assert.equal(meetingPlaceMatches(venues, '').length, 0);
  assert.equal(meetingPlaceMatches(venues, 'Bar').length, 5);
  assert.equal(meetingPlaceMatches([hidden], 'Members').length, 0);
  assert.equal(meetingPlaceMatches([hidden], 'Members', true).length, 1);
});

test('a published place suggestion stays compact and has explicit change and cancel actions', () => {
  const h = harness('src/components/event-place-suggestions.tsx', 'EventPlaceSuggestions', {
    id: 'event',
    scheduleRevision: 1,
    audienceRevision: 1,
    suggestionRevision: 1,
    own: { place: 'Park', venueId: null },
    suggestions: [{ personId: 'friend', displayName: 'Maja', place: 'Park', venueId: null }],
    canSuggest: true,
    organizer: false,
    initial: {
      title: 'Beer',
      note: '',
      when: { kind: 'date', date: '2026-10-30', timeZone: 'Europe/Oslo' },
    },
    eventRevision: 1,
    state: 'tentative',
    ghosted: false,
    audienceNames: 'Maja',
  });
  assert.equal(
    h.render().some((n) => n.type === 'MeetingPlaceInput'),
    false,
  );
  h.button('Change suggestion').props.onPress();
  assert.equal(h.render().find((n) => n.type === 'MeetingPlaceInput')!.props.value, 'Park');
  h.button('Cancel').props.onPress();
  assert.equal(
    h.render().some((n) => n.type === 'MeetingPlaceInput'),
    false,
  );
});

test('visit correction keeps an exact existing time and never offers an undecided time', () => {
  const calls: string[][] = [];
  const h = harness('src/components/event-schedule.tsx', 'EventSchedule', {
    date: '2026-10-25',
    time: '19:07',
    timeZone: 'Europe/Oslo',
    requiredTime: true,
    onChange: (...args: string[]) => calls.push(args),
  });
  h.render()
    .find((n) => n.props.accessibilityLabel === 'Change time: 19:07')!
    .props.onPress();
  assert.equal(
    h.render().some((n) => n.type === 'Button' && label(n) === 'Time to be decided'),
    false,
  );
  const list = h.render().find((n) => n.type === 'FlatList')!;
  assert.ok(list.props.data.includes('19:07'));
  list.props.renderItem({ item: '19:07' }).props.onPress();
  assert.deepEqual(calls, [['2026-10-25', '19:07']]);
});
