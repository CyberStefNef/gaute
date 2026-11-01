import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { createGroupConnectionToast } from '../src/lib/group-connection-toast';

for (const available of [true, false])
  test(`the actual toast retry ${available ? 'restores the shared account before group synchronization' : 'keeps group actions fenced if account recovery is required'}`, async () => {
    const calls: string[] = [];
    const toasts: any[] = [];
    const toast: any = (message: string, options: any) => toasts.push({ message, ...options });
    toast.dismiss = () => {};
    const mocks: Record<string, any> = {
      'zustand/react/shallow': { useShallow: (select: unknown) => select },
      react: {
        useMemo: (create: () => any) => create(),
        useEffect: (effect: () => any) => effect(),
      },
      '@/lib/store': {
        useStore: () => ({
          shared: true,
          currentMemberId: 'owned-member',
          sharedStatus: 'offline',
          sharedError: '',
          pendingChanges: 0,
          syncShared: async () => {
            calls.push('sync');
          },
        }),
      },
      '@/lib/social-context': {
        useSocial: () => ({
          connect: async () => {
            calls.push('connect');
            return available ? {} : null;
          },
        }),
      },
      '@/lib/language': { useTranslation: () => ({ t: (text: string) => text }) },
      '@/lib/group-connection-toast': { createGroupConnectionToast },
      './ui/sonner': { toast },
    };
    const code = transformSync(readFileSync('src/components/group-connection-notice.tsx', 'utf8'), {
      loader: 'tsx',
      format: 'cjs',
    }).code;
    const module: any = { exports: {} };
    new Function('require', 'module', 'exports', code)(
      (key: string) => {
        assert.ok(key in mocks, key);
        return mocks[key];
      },
      module,
      module.exports,
    );
    module.exports.GroupConnectionNotice();
    toasts[0].action.onClick();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, available ? ['connect', 'sync'] : ['connect']);
    if (!available) assert.match(toasts.at(-1).message, /Offline/);
  });
