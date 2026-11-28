import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_TOUR_STEPS,
  APP_TOUR_VERSION,
  TOUR_CARD_GAP,
  appTourOffered,
  measureTourTarget,
  registerTourTarget,
  showsAppTour,
  tourCardPlacement,
  tourReturnPath,
  tourStepRoute,
  measureTourStep,
  useAppTour,
  visibleTourRect,
  type TourRect,
} from '../src/lib/app-tour';

test('the tour is offered on the five primary tabs only', () => {
  for (const path of ['/explore', '/prices', '/tonight', '/activity', '/community'])
    assert.ok(showsAppTour(path), path);
  for (const path of ['/account', '/settings', '/filters', '/venue/abc', '/social-inbox', '/join'])
    assert.ok(!showsAppTour(path), path);
});

test('the offer appears until a marker for this version is saved', () => {
  assert.equal(appTourOffered(null), false);
  assert.equal(appTourOffered(undefined), false);
  assert.equal(appTourOffered('yes'), false);
  assert.equal(appTourOffered(APP_TOUR_VERSION - 1), false);
  assert.equal(appTourOffered(APP_TOUR_VERSION), true);
  assert.equal(appTourOffered(APP_TOUR_VERSION + 1), true);
});

test('the tour explains the tabs, then going out together, friends and their privacy', () => {
  assert.deepEqual(
    APP_TOUR_STEPS.map((step) => step.title),
    [
      'Find a bar',
      'Compare prices',
      'Plan tonight',
      'Go out together',
      'Plan a route',
      'Add friends',
      'Up for a beer?',
      'Friends map',
      'Routes and Events',
      'Activity',
      'Inbox',
      'Ghost',
    ],
  );
  assert.deepEqual(
    APP_TOUR_STEPS.map((_, index) => tourStepRoute(index).pathname),
    [
      '/explore',
      '/prices',
      '/tonight',
      '/tonight',
      '/tonight',
      '/community',
      '/community',
      '/community',
      '/community',
      '/activity',
      '/activity',
      '/activity',
    ],
  );
  // Friends controls live in the Friends section, whichever section was open last.
  for (const index of [5, 6, 7, 8]) assert.equal(tourStepRoute(index).section, 'friends');
});

test('a step without its control shows its alternative, or its own copy centred', async () => {
  const window = { width: 400, height: 800 };
  const step = APP_TOUR_STEPS.find((item) => item.instead)!;
  assert.deepEqual(await measureTourStep(step, window), { title: step.title, body: step.body });
  const rect = { x: 16, y: 120, width: 360, height: 160 };
  const cleanup = registerTourTarget(step.instead!.target, {
    current: { measureInWindow: (done) => done(rect.x, rect.y, rect.width, rect.height) },
  });
  assert.deepEqual(await measureTourStep(step, window), {
    title: step.instead!.title,
    body: step.instead!.body,
    rect,
  });
  cleanup();
});

test('the tour ends where it started, or on Explore when it started elsewhere', () => {
  assert.equal(tourReturnPath('/tonight'), '/tonight');
  assert.equal(tourReturnPath('/settings'), '/explore');
});

test('the card sits on the side of the spotlight with more room', () => {
  const header: TourRect = { x: 300, y: 40, width: 44, height: 44 };
  assert.deepEqual(tourCardPlacement(header, 800), {
    side: 'below',
    offset: 84 + TOUR_CARD_GAP,
  });
  const tab: TourRect = { x: 100, y: 740, width: 70, height: 56 };
  assert.deepEqual(tourCardPlacement(tab, 800), { side: 'above', offset: 60 + TOUR_CARD_GAP });
  assert.deepEqual(tourCardPlacement(undefined, 800), { side: 'center', offset: 0 });
});

test('a hidden or scrolled-away control is not spotlit', () => {
  const window = { width: 400, height: 800 };
  assert.ok(visibleTourRect({ x: 10, y: 10, width: 40, height: 40 }, window));
  assert.ok(!visibleTourRect({ x: 0, y: 0, width: 0, height: 0 }, window));
  assert.ok(!visibleTourRect({ x: 10, y: -60, width: 40, height: 40 }, window));
  assert.ok(!visibleTourRect({ x: 10, y: 900, width: 40, height: 40 }, window));
});

test('measuring picks the visible instance of a target registered by several headers', async () => {
  const node = (rect: TourRect) => ({
    current: {
      measureInWindow: (done: (x: number, y: number, w: number, h: number) => void) =>
        done(rect.x, rect.y, rect.width, rect.height),
    },
  });
  const window = { width: 400, height: 800 };
  const hidden = registerTourTarget('inbox', node({ x: 0, y: 0, width: 0, height: 0 }));
  const shown = registerTourTarget('inbox', node({ x: 270, y: 8, width: 44, height: 44 }));
  assert.deepEqual(await measureTourTarget('inbox', window), {
    x: 270,
    y: 8,
    width: 44,
    height: 44,
  });
  shown();
  assert.equal(await measureTourTarget('inbox', window), undefined);
  hidden();
});

test('the offer only opens once, and the tour steps forward and back within bounds', () => {
  const tour = useAppTour.getState();
  tour.offer();
  assert.equal(useAppTour.getState().phase, 'offer');
  tour.begin('/prices');
  tour.offer();
  assert.equal(useAppTour.getState().phase, 'touring');
  assert.equal(useAppTour.getState().start, '/prices');
  tour.previous();
  assert.equal(useAppTour.getState().step, 0);
  for (let index = 1; index < APP_TOUR_STEPS.length; index++) tour.next();
  assert.equal(useAppTour.getState().step, APP_TOUR_STEPS.length - 1);
  tour.next();
  assert.equal(useAppTour.getState().phase, 'idle');
  tour.finish();
});
