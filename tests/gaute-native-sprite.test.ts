import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';

function nativeSprite() {
  let ui = false;
  let now = 0;
  let cursor = 0;
  let renders = 0;
  let cleanup: (() => void) | undefined;
  let dependencies: unknown[] | undefined;
  const queue: (() => void)[] = [];
  const clocks: {
    current: number;
    animation?: { from: number; start: number; target: number; duration: number; loop?: boolean };
    shared: { readonly value: number; set(next: any): void };
  }[] = [];
  const source = new URL('../src/components/gaute-animated-sprite.native.tsx', import.meta.url);
  const mocks: Record<string, unknown> = {
    react: {
      memo: (component: unknown) => component,
      useState: () => {
        throw new Error('Native sprite playback must not schedule React state updates');
      },
      useEffect(effect: () => () => void, next: unknown[]) {
        if (!dependencies || next.some((value, i) => value !== dependencies![i])) {
          cleanup?.();
          dependencies = next;
          cleanup = effect();
        }
      },
    },
    'react-native-worklets': {
      scheduleOnUI: (work: () => void) => queue.push(work),
      scheduleOnRN: () => {
        throw new Error('Native sprite playback must not call RN');
      },
    },
    'react-native-reanimated': {
      Easing: { linear: 'linear' },
      useSharedValue(initial: number) {
        const index = cursor++;
        if (!clocks[index]) {
          const clock = {
            current: initial,
            animation: undefined as (typeof clocks)[number]['animation'],
            shared: {
              get value() {
                assert.ok(ui, 'Do not read the sprite clock from RN');
                return clock.current;
              },
              set(next: number | { target: number; duration: number; loop?: boolean }) {
                assert.ok(ui);
                if (typeof next === 'number') {
                  clock.current = next;
                  clock.animation = undefined;
                } else clock.animation = { ...next, from: clock.current, start: now };
              },
            },
          };
          clocks[index] = clock;
        }
        return clocks[index].shared;
      },
      useDerivedValue: (read: () => number) => ({
        get value() {
          assert.ok(ui);
          return read();
        },
      }),
      withTiming: (target: number, { duration, easing }: { duration: number; easing: string }) => {
        assert.ok(ui);
        assert.equal(easing, 'linear');
        return { target, duration };
      },
      withRepeat: (animation: object, repetitions: number, reverse: boolean) => {
        assert.ok(ui);
        assert.equal(repetitions, -1);
        assert.equal(reverse, false);
        return { ...animation, loop: true };
      },
      cancelAnimation: (shared: unknown) => {
        assert.ok(ui);
        clocks.find((clock) => clock.shared === shared)!.animation = undefined;
      },
    },
    './gaute-map-avatar': { GauteSprite: 'GauteSprite' },
  };
  const module = { exports: {} as { GauteAnimatedSprite(props: any): any } };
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
  let tree: any;
  const onUI = <T>(work: () => T) => {
    ui = true;
    try {
      return work();
    } finally {
      ui = false;
    }
  };
  return {
    draw(props: any) {
      renders++;
      cursor = 0;
      tree = module.exports.GauteAnimatedSprite(props);
      return tree;
    },
    flushUI: () =>
      onUI(() => {
        while (queue.length) queue.shift()!();
      }),
    frame: () => onUI(() => tree.props.frame.value),
    stepUI(elapsed: number) {
      onUI(() => {
        now += elapsed;
        for (const clock of clocks) {
          const animation = clock.animation;
          if (!animation) continue;
          const age = now - animation.start;
          const phase = animation.loop
            ? (age % animation.duration) / animation.duration
            : Math.min(1, age / animation.duration);
          clock.current = animation.from + (animation.target - animation.from) * phase;
          if (!animation.loop && phase === 1) clock.animation = undefined;
        }
      });
    },
    animations: () => clocks.filter((clock) => clock.animation).length,
    renders: () => renders,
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

test('native sprite frames play at the original cadence without RN timers or React rerenders', (t) => {
  t.mock.method(globalThis, 'setInterval', () => {
    throw new Error('Unexpected RN sprite timer');
  });
  const f = nativeSprite();
  const onLoad = () => {};
  const tree = f.draw({ ...props, onLoad });
  assert.equal(tree.props.onLoad, onLoad);
  assert.equal(f.frame(), 0);
  f.flushUI();
  for (let frame = 1; frame < 8; frame++) {
    f.stepUI(110);
    assert.equal(f.frame(), frame);
  }
  assert.equal(f.animations(), 0);
  f.stepUI(60 * 60 * 1000);
  assert.equal(f.frame(), 7);
  assert.equal(f.renders(), 1);
});

test('native walking continues through an RN stall and a new sequence starts on its first frame', () => {
  const f = nativeSprite();
  f.draw({ ...props, mode: 'walk', loop: true });
  f.flushUI();
  for (let tick = 1; tick <= 1000; tick++) {
    f.stepUI(110);
    assert.equal(f.frame(), tick % 8);
  }
  f.stepUI(1500);
  assert.equal(f.frame(), Math.floor((1500 % 880) / 110));
  assert.equal(f.renders(), 1, 'The RN component has not run again during playback');
  f.draw({ ...props, animationId: 2 });
  assert.equal(f.frame(), 0, 'A new sequence must not flash the previous frame');
  f.flushUI();
  f.stepUI(110);
  assert.equal(f.frame(), 1);
});

test('pause, hidden sprites, reduced motion and unmount cancel the native sprite clock', () => {
  const f = nativeSprite();
  f.draw({ ...props, loop: true });
  f.flushUI();
  f.stepUI(220);
  assert.equal(f.frame(), 2);
  f.draw({ ...props, animate: false });
  assert.equal(f.frame(), 0);
  f.flushUI();
  assert.equal(f.animations(), 0);
  f.stepUI(60_000);
  assert.equal(f.frame(), 0);
  f.draw({ ...props, animationId: 2, loop: true });
  f.flushUI();
  assert.equal(f.animations(), 1);
  f.unmount();
  f.flushUI();
  assert.equal(f.animations(), 0);
});
