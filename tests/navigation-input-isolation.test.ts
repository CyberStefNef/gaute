import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { SimulatedClock } from 'xstate';
import { CompanionBehavior } from '@gaute/companion-engine';
import { GautePresence } from '../src/lib/gaute-presence';
import * as paths from '../src/lib/navigation';

function navigation(presence: GautePresence) {
  let path = '/explore';
  const calls: string[] = [];
  const router = Object.fromEntries(
    ['push', 'replace', 'navigate', 'dismissTo'].map((method) => [
      method,
      (href: string) => {
        calls.push(method + ':' + href);
        path = href;
        presence.setRoute(path);
      },
    ]),
  );
  const mocks: Record<string, unknown> = {
    react: { useCallback: (fn: unknown) => fn, useMemo: (make: () => unknown) => make() },
    'expo-router': {
      router,
      useNavigationContainerRef: () => ({
        getRootState: () => ({
          index: 0,
          routes: [{ name: paths.tabForPath(path) ? '(tabs)' : path.slice(1) }],
        }),
      }),
    },
    './gaute-context': { useGaute: () => presence },
    './navigation': paths,
  };
  const module = {
    exports: {} as {
      useAppNavigation: () => {
        open: (path: string) => void;
        selectTab: (tab: 'map' | 'list' | 'tonight', navigate: () => void) => void;
        prepare: () => void;
      };
    },
  };
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync('src/lib/use-app-navigation.ts', 'utf8'), {
      loader: 'ts',
      format: 'cjs',
    }).code,
  )((id: string) => mocks[id], module, module.exports);
  return { calls, get: () => module.exports.useAppNavigation() };
}
const presence = () =>
  new GautePresence(
    new CompanionBehavior({ owner: 'map', clock: new SimulatedClock(), autoStart: false }),
  );

test('router dispatch finishes before avatar work, even when capture never resolves', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gaute = presence();
  let captures = 0,
    notifications = 0;
  gaute.attachMap(() => {
    captures++;
    return new Promise(() => {});
  });
  gaute.subscribe(() => notifications++);
  const app = navigation(gaute);
  app.get().prepare();
  assert.equal(captures, 0, 'Press-in only schedules optional prefetch');
  app.get().open('/prices');
  assert.deepEqual(app.calls, ['navigate:/prices']);
  assert.equal(captures, 0);
  assert.equal(
    gaute.getSnapshot().flight,
    undefined,
    'No mascot flight is required for the destination to commit',
  );
  const afterRoute = notifications;
  t.mock.timers.tick(0);
  assert.equal(gaute.getSnapshot().flight?.from, 'map');
  assert.equal(gaute.getSnapshot().flight?.to, 'list');
  assert.ok(notifications > afterRoute);
  gaute.cancelDeferred();
});

test('rapid tab input keeps one latest mascot effect and does not wait for its predecessor', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gaute = presence();
  const app = navigation(gaute);
  for (let i = 0; i < 100; i++) {
    app.get().selectTab('list', () => gaute.setRoute('/prices'));
    app.get().selectTab('tonight', () => gaute.setRoute('/tonight'));
  }
  assert.equal(gaute.getSnapshot().route, '/tonight');
  assert.equal(gaute.getSnapshot().flight, undefined);
  t.mock.timers.tick(0);
  assert.equal(gaute.getSnapshot().flight?.to, 'tonight');
  const id = gaute.getSnapshot().flight!.id;
  t.mock.timers.tick(100);
  assert.equal(gaute.getSnapshot().flight?.id, id, 'Older queued tab animations cannot replay');
  gaute.cancelDeferred();
});

test('leaving a destination cancels its pending avatar effect; capture failures do not stop navigation', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gaute = presence();
  gaute.attachMap(() => {
    throw Error('Native map unavailable');
  });
  const app = navigation(gaute);
  app.get().open('/prices');
  gaute.setRoute('/explore');
  t.mock.timers.tick(0);
  assert.equal(gaute.getSnapshot().flight, undefined);
  app.get().open('/account');
  assert.equal(gaute.getSnapshot().route, '/account');
  t.mock.timers.tick(0);
  assert.equal(gaute.getSnapshot().interaction?.kind, 'account');
  gaute.cancelDeferred();
});
