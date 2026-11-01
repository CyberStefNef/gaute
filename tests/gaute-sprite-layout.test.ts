import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';
import * as companion from '../src/lib/map-companion';

function sprite() {
  const jsx = (type: unknown, props: any) => ({ type, props });
  const source = new URL('../src/components/gaute-map-avatar.tsx', import.meta.url);
  const module = { exports: {} as { GauteSprite(props: any): any } };
  const mocks: Record<string, unknown> = {
    react: { memo: (component: unknown) => component },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Image: 'Image', View: 'View', Text: 'Text', Pressable: 'Pressable' },
    'react-native-reanimated': {
      __esModule: true,
      default: { Image: 'Image' },
      useAnimatedStyle: (read: () => Record<string, unknown>) =>
        new Proxy({}, { get: (_target, key: string) => read()[key] }),
    },
    '@/lib/appearance': {},
    '@/lib/language': {},
    '@/lib/map-companion': companion,
    '../../assets/gaute/map-sprites.png': 'atlas',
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
  return module.exports.GauteSprite;
}
function imagePath(node: any): any[] {
  if (!node) return [];
  if (typeof node.type === 'function') return imagePath(node.type(node.props));
  if (node.type === 'Image') return [node];
  for (const child of [node.props.children].flat()) {
    const path = imagePath(child);
    if (path.length) return [node, ...path];
  }
  return [];
}

test('zooming and animating Gaute reuse one native atlas request size', () => {
  const draw = sprite();
  const requests = new Set<string>();
  for (let size = 32; size <= 48; size++)
    for (const mode of companion.COMPANION_MODES)
      for (let frame = 0; frame < 8; frame++) {
        const tree = draw({ mode, frame, facing: 1, spriteSize: size });
        const image = imagePath(tree).at(-1);
        assert.equal(image.props.source, 'atlas');
        requests.add(JSON.stringify([image.props.style.width, image.props.style.height]));
        assert.equal(tree.props.style.width, size);
        assert.equal(tree.props.style.height, size * 1.5);
      }
  assert.equal(requests.size, 1, 'iOS must not request a newly sized atlas for each zoom step');
});

test('native clock updates preserve the same fixed atlas and crop as every static sprite frame', () => {
  const draw = sprite();
  for (const size of [32, 42, 48])
    for (const facing of [-1, 1])
      for (const mode of companion.COMPANION_MODES) {
        const clock = { value: 0 };
        const tree = draw({ mode, frame: clock, facing, spriteSize: size });
        const image = imagePath(tree).at(-1);
        const [layout, animated] = image.props.style;
        for (let frame = 0; frame < 8; frame++) {
          clock.value = frame;
          const fixed = imagePath(draw({ mode, frame, facing, spriteSize: size })).at(-1);
          assert.equal(layout.width, fixed.props.style.width);
          assert.equal(layout.height, fixed.props.style.height);
          assert.deepEqual(animated.transform, fixed.props.style.transform);
        }
      }
});

test('fixed-size atlas transforms preserve every frame, pose, and facing at each zoom size', () => {
  const draw = sprite();
  for (const size of [32, 37, 48])
    for (const facing of [-1, 1])
      for (const [row, mode] of companion.COMPANION_MODES.entries())
        for (let frame = 0; frame < 8; frame++) {
          const path = imagePath(draw({ mode, frame, facing, spriteSize: size }));
          const image = path.at(-1);
          const scale = path
            .slice(0, -1)
            .reduce(
              (value, node) =>
                value *
                (node.props.style.transform?.find((item: any) => 'scale' in item)?.scale ?? 1),
              1,
            );
          const [horizontal, vertical] = image.props.style.transform;
          assert.equal(
            horizontal.translateX * scale,
            (-(frame * companion.COMPANION_ATLAS_STRIDE + companion.COMPANION_ATLAS_GUTTER) *
              size) /
              companion.COMPANION_ATLAS_FRAME,
          );
          assert.equal(
            vertical.translateY * scale,
            (-(row * companion.COMPANION_ATLAS_ROW_STRIDE + companion.COMPANION_ATLAS_GUTTER) *
              size) /
              companion.COMPANION_ATLAS_FRAME,
          );
          assert.deepEqual(path[0].props.style.transform, [{ scaleX: facing }]);
        }
});
