import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import type { ReactElement } from 'react';

function sprite() {
  let state: unknown;
  let dependencies: unknown[] | undefined;
  let cleanup: (() => void) | undefined;
  let updates = 0;
  const source = new URL('../src/components/gaute-animated-sprite.tsx', import.meta.url);
  const module = { exports: {} as { GauteAnimatedSprite: (props: any) => ReactElement<any> } };
  const mocks: Record<string, unknown> = {
    react: {
      memo: (component: unknown) => component,
      useState(initial: unknown) {
        state ??= initial;
        return [
          state,
          (next: unknown) => {
            state = next;
            updates++;
          },
        ];
      },
      useEffect(effect: () => (() => void) | undefined, next: unknown[]) {
        if (!dependencies || next.some((value, i) => value !== dependencies![i])) {
          cleanup?.();
          dependencies = next;
          cleanup = effect();
        }
      },
    },
    './gaute-map-avatar': { GauteSprite: 'GauteSprite' },
  };
  const fallback = createRequire(source);
  new Function(
    'require',
    'module',
    'exports',
    transformSync(readFileSync(source, 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
      jsx: 'automatic',
    }).code,
  )((id: string) => (id in mocks ? mocks[id] : fallback(id)), module, module.exports);
  return {
    draw: module.exports.GauteAnimatedSprite,
    updates: () => updates,
    unmount: () => cleanup?.(),
  };
}

const props = {
  animationId: 1,
  animate: true,
  loop: false,
  mode: 'wave',
  facing: 1,
  spriteSize: 42,
};

test('a finite companion pose stops scheduling renders after its final sprite frame', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = sprite();
  t.after(f.unmount);
  assert.equal(f.draw(props).props.frame, 0);
  for (let frame = 1; frame < 8; frame++) {
    t.mock.timers.tick(110);
    assert.equal(f.draw(props).props.frame, frame);
  }
  t.mock.timers.tick(60 * 60 * 1000);
  assert.equal(f.updates(), 7, 'a completed pose does no more React work, even after an hour');
  assert.equal(f.draw(props).props.frame, 7);
});

test('walking cycles stay bounded and a new animation immediately displays its first frame', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = sprite();
  t.after(f.unmount);
  const walking = { ...props, loop: true, mode: 'walk' };
  f.draw(walking);
  for (let tick = 1; tick <= 1000; tick++) {
    t.mock.timers.tick(110);
    assert.equal(f.draw(walking).props.frame, tick % 8);
  }
  assert.equal(f.draw({ ...props, animationId: 2 }).props.frame, 0);
  t.mock.timers.tick(110);
  assert.equal(f.draw({ ...props, animationId: 2 }).props.frame, 1);
});

test('pause, reduced motion, hidden companions and unmounting stop sprite timers', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = sprite();
  f.draw({ ...props, loop: true });
  t.mock.timers.tick(110);
  assert.equal(f.draw({ ...props, loop: true }).props.frame, 1);
  assert.equal(f.draw({ ...props, animate: false }).props.frame, 0);
  t.mock.timers.tick(60_000);
  assert.equal(f.updates(), 1);
  f.draw({ ...props, animationId: 2, loop: true });
  t.mock.timers.tick(110);
  assert.equal(f.updates(), 2);
  f.unmount();
  t.mock.timers.tick(60_000);
  assert.equal(f.updates(), 2);
});
