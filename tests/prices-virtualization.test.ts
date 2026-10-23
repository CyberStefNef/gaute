import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let collapseWindowFix = false;
const { transformSync } = require('@babel/core');
const source = fileURLToPath(
  new URL(
    '../node_modules/@react-native/virtualized-lists/Lists/VirtualizeUtils.js',
    import.meta.url,
  ),
);
const module = { exports: {} as any };
new Function(
  'require',
  'module',
  'exports',
  transformSync(readFileSync(source, 'utf8'), {
    filename: source,
    presets: [
      fileURLToPath(
        new URL('../node_modules/@react-native/babel-preset/src/index.js', import.meta.url),
      ),
    ],
    babelrc: false,
    configFile: false,
  }).code,
)(
  (id: string) => {
    if (id === 'react-native/react-private-interface')
      return {
        ReactNativeFeatureFlags: { fixVirtualizeListCollapseWindowSize: () => collapseWindowFix },
      };
    return require(id);
  },
  module,
  module.exports,
);

for (const enabled of [false, true])
  test(`measured Prices spacing keeps the RN render window bounded (collapse fix ${enabled})`, () => {
    collapseWindowFix = enabled;
    const props = {
      data: Array.from({ length: 5000 }),
      getItemCount: (rows: unknown[]) => rows.length,
    };
    const metrics = (spacingInside: boolean) => ({
      getCellMetricsApprox: (index: number) => ({
        index,
        offset: index * 212,
        length: spacingInside ? 212 : 200,
      }),
    });
    // With seven viewports, this overscan edge is 204: inside an external gap
    // between rows [0, 200] and [212, 412], but inside a row padded to 212.
    const scroll = { offset: 0, velocity: 0, visibleLength: 51, zoomScale: 1 };
    const { computeWindowedRenderLimits } = module.exports;
    let padded = { first: 0, last: 7 };
    let externalGap = padded;
    for (let batch = 0; batch < 20; batch++) {
      padded = computeWindowedRenderLimits(props, 8, 7, padded, metrics(true), scroll);
      externalGap = computeWindowedRenderLimits(props, 8, 7, externalGap, metrics(false), scroll);
    }
    assert.deepEqual(padded, { first: 0, last: 0 });
    assert.ok(
      externalGap.last > 100,
      'an unmeasured gap makes successive batches expand needlessly',
    );
  });
