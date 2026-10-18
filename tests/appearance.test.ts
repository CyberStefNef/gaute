import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { THEME } from '../src/lib/theme';

const bootstrap = readFileSync('public/appearance.js', 'utf8');
function boot(saved: string | null, systemDark: boolean, blocked = false) {
  let dark = false;
  const style: Record<string, string> = {};
  vm.runInNewContext(bootstrap, {
    localStorage: {
      getItem: () => {
        if (blocked) throw new Error('blocked');
        return saved;
      },
    },
    matchMedia: () => ({ matches: systemDark }),
    document: {
      documentElement: {
        classList: {
          toggle: (_: string, value: boolean) => {
            dark = value;
          },
        },
        style,
      },
    },
  });
  return { dark, scheme: style.colorScheme };
}
test('appearance at first paint follows the system unless a saved choice overrides it', () => {
  assert.deepEqual(boot(null, true), { dark: true, scheme: 'dark' });
  assert.deepEqual(boot(null, false), { dark: false, scheme: 'light' });
  assert.deepEqual(boot('"light"', true), { dark: false, scheme: 'light' });
  assert.deepEqual(boot('"dark"', false), { dark: true, scheme: 'dark' });
  assert.equal(boot('"system"', true).dark, true);
  assert.equal(boot('"system"', false).dark, false);
});
test('appearance remains usable with blocked, corrupt, or obsolete stored preferences', () => {
  assert.equal(boot(null, true, true).dark, true);
  assert.equal(boot('{bad', true).dark, true);
  assert.equal(boot('"obsolete"', false).dark, false);
});
function luminance(hex: string) {
  const rgb = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
test('both palettes give normal text at least 4.5:1 contrast on their surfaces', () => {
  for (const [scheme, colors] of Object.entries(THEME)) {
    const pairs = [
      [colors.foreground, colors.background],
      [colors.cardForeground, colors.card],
      [colors.mutedForeground, colors.card],
      [colors.primary, colors.card],
      [colors.primaryForeground, colors.primary],
      [colors.accentForeground, colors.accent],
    ];
    for (const [foreground, background] of pairs) {
      const a = luminance(foreground),
        b = luminance(background);
      assert.ok(
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5,
        `${scheme}: ${foreground} on ${background}`,
      );
    }
  }
});

test('NativeWind compiles both palettes as native root variables', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const postcss = require('postcss');
  const tailwind = require('tailwindcss');
  const { cssToReactNativeRuntime } = require('react-native-css-interop/css-to-rn');
  const config = require('../tailwind.config.js');
  const compiled = await postcss([
    tailwind({ ...config, content: [{ raw: 'dark bg-background text-foreground bg-card' }] }),
  ]).process(readFileSync('global.css', 'utf8'), { from: undefined });
  const { rootVariables } = cssToReactNativeRuntime(compiled.css, {
    darkMode: { type: 'class', value: 'dark' },
  });
  for (const token of ['--background', '--foreground', '--card']) {
    assert.ok(rootVariables[token].light, `${token}: light palette missing`);
    assert.ok(rootVariables[token].dark, `${token}: dark palette missing`);
    assert.notDeepEqual(rootVariables[token].light, rootVariables[token].dark);
  }
});
