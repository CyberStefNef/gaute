import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

test('only the focused game hides app chrome, and old cleanup cannot release a newer game', () => {
  let owner: unknown;
  let focus: () => (() => void) | undefined;
  const jsx = (type: any, props: any) => {
    if (type.context) type.context.value = props.value;
    return { type, props };
  };
  const mocks: Record<string, any> = {
    react: {
      createContext: (value: unknown) => {
        const context: any = { value };
        context.Provider = { context };
        return context;
      },
      useContext: (context: any) => context.value,
      useCallback: (callback: unknown) => callback,
      useState: () => [
        owner,
        (next: any) => {
          owner = typeof next === 'function' ? next(owner) : next;
        },
      ],
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'expo-router': {
      useFocusEffect: (callback: typeof focus) => {
        focus = callback;
      },
    },
  };
  const compiled = transformSync(readFileSync('src/lib/game-presentation.tsx', 'utf8'), {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  }).code;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', compiled)(
    (id: string) => mocks[id],
    module,
    module.exports,
  );
  const { GamePresentationProvider, useGamePresentation, AppChrome } = module.exports;
  const render = () => {
    GamePresentationProvider({ children: null });
    return AppChrome({ children: 'tabs and companion' });
  };
  assert.equal(render(), 'tabs and companion');
  useGamePresentation(false);
  assert.equal(focus!(), undefined);
  assert.equal(render(), 'tabs and companion');
  useGamePresentation(true);
  const releaseFirst = focus!()!;
  assert.equal(render(), null);
  useGamePresentation(true);
  const releaseSecond = focus!()!;
  releaseFirst();
  assert.equal(render(), null);
  releaseSecond();
  assert.equal(render(), 'tabs and companion');
  useGamePresentation(true);
  const releaseOnBlur = focus!()!;
  assert.equal(render(), null);
  releaseOnBlur();
  assert.equal(render(), 'tabs and companion');
});
