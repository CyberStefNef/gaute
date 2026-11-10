import { useShallow } from 'zustand/react/shallow';
import { reducesDisclosure } from '@/lib/group-privacy-actions';
import { useEffect, useRef, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { makeFunctionReference } from 'convex/server';
import { useStore } from '@/lib/store';
import { useSocial } from '@/lib/social-context';
import { configureGroupSocial, type Credentials, type GroupMethod } from '@/lib/group-client';
import type { QueueSnapshot, QueueOperation } from '@/lib/shared-protocol';
import { useTranslation } from '@/lib/language';
import { SafeAreaView, ModalSafeAreaProvider } from './ui/safe-area';
import { Button } from './ui/button';
import { Text } from './ui/text';

const RESTORE_INTERVAL_MS = 5 * 60_000;

type Review = {
  names: string[];
  actions: string[];
  ghost: boolean;
  finish: (confirmed: boolean) => void;
};
function actions(method: GroupMethod, input: any): string[] {
  if (method === 'apply')
    return (input as QueueOperation[]).map((op) => {
      if (op.type === 'add') return `Add stop: ${op.item?.venue || ''}`;
      if (op.type === 'drink') return `Change my drink count by ${op.delta}`;
      if (op.type === 'remove') return 'Remove a stop';
      return `Change a stop${op.patch?.note !== undefined ? ': ' + String(op.patch.note).slice(0, 160) : ''}`;
    });
  return [
    {
      create: 'Create a group',
      prepareCreate: 'Create a group',
      prepareJoin: 'Join this group',
      lifecycle: 'Manage group',
      snapshot: 'View this group',
      presence: 'Share my selected venue or journey',
      comeHere: 'Invite this group to my selected venue',
      ratings: 'Share my rating action',
      routes: 'Share my route action',
      paymentRounds: 'Update shared round bookkeeping',
      member: 'Update my group membership',
      notifications: 'Update group notifications',
      safety: 'Update group safety',
      viewShare: 'Create a view-only group invite',
      deleteMembership: 'Remove my group membership',
    }[method] || 'Update this group',
  ];
}
export function GroupPrivacyBridge() {
  const store = useStore(
    useShallow((state) => ({
      groupPrivacyProofs: state.groupPrivacyProofs,
      importGroupAccess: state.importGroupAccess,
      ready: state.ready,
    })),
  );
  const state = useRef(store);
  useEffect(() => {
    state.current = store;
  }, [store]);
  const { backend, privacyBackend, connect } = useSocial();
  const connected = useRef(backend);
  useEffect(() => {
    connected.current = backend;
  }, [backend]);
  const [review, setReview] = useState<Review | null>(null);
  const pending = useRef<Review | null>(null);
  const { t } = useTranslation();
  const translate = useRef(t);
  useEffect(() => {
    translate.current = t;
  }, [t]);
  const preparations = useRef(new WeakMap<object, () => Promise<void>>());
  const prepare = useRef((runtime: NonNullable<typeof backend>) => {
    let callback = preparations.current.get(runtime);
    if (!callback) {
      let adopted = '';
      let restoredAt = 0;
      let preparing: Promise<void> | undefined;
      callback = () => {
        if (preparing) return preparing;
        preparing = (async () => {
          if (!state.current.ready) throw Error('Saved groups are still loading.');
          // Restoring reads the encrypted group vault; refresh it per connection
          // and periodically for other devices' saves, not before every action.
          if (Date.now() - restoredAt > RESTORE_INTERVAL_MS) {
            await state.current.importGroupAccess(await runtime.restoredGroupAccess());
            restoredAt = Date.now();
          }
          const proofs = await state.current.groupPrivacyProofs(),
            key = JSON.stringify(proofs);
          if (key === adopted) return;
          await runtime.adoptGroups(proofs);
          adopted = key;
        })().finally(() => {
          preparing = undefined;
        });
        return preparing;
      };
      preparations.current.set(runtime, callback);
    }
    runtime.setPrepareGroups(callback);
  });
  useEffect(() => {
    if (privacyBackend) prepare.current(privacyBackend);
  }, [privacyBackend]);
  useEffect(() => {
    if (backend) {
      prepare.current(backend);
      void backend
        .ensureGroups()
        .then(() => backend.flushPrivacy())
        .catch(() => {});
    }
  }, [backend]);
  useEffect(() => {
    async function runtime() {
      const value = connected.current ?? (await connect());
      if (!value) throw Error('Social connection unavailable. Your saved plans remain available.');
      connected.current = value;
      prepare.current(value);
      return value;
    }
    let alive = true;
    const confirm = (value: Omit<Review, 'finish'>) =>
      new Promise<boolean>((resolve) => {
        // A second action cannot replace another action's consent dialog.
        if (!alive || pending.current) return resolve(false);
        const next: Review = {
          ...value,
          finish: (confirmed) => {
            pending.current = null;
            setReview(null);
            resolve(confirmed);
          },
        };
        pending.current = next;
        setReview(next);
      });
    configureGroupSocial({
      privacyRevision: () => connected.current?.getGhostSnapshot()?.privacyRevision,
      async sharePaymentDetails(credentials) {
        const backend = await runtime();
        await backend.ensureGroups();
        const [details, recipients, ghost] = await Promise.all([
          backend.query(makeFunctionReference<'query'>('groupPrivacy:paymentDetails'), credentials),
          backend.query(makeFunctionReference<'query'>('groupPrivacy:audience'), credentials),
          backend.query(makeFunctionReference<'query'>('social:ghost'), {}),
        ]);
        const active = ghost.mode !== 'off' && (ghost.until === null || ghost.until > Date.now());
        if (
          !(await confirm({
            names: recipients.members.map((m: { name: string }) => m.name),
            actions: [
              translate.current('Share my round details'),
              translate.current('My rounds paid: %{count}', { count: details.count }),
              ...(details.paidLast ? [translate.current('I paid the last round')] : []),
            ],
            ghost: active,
          }))
        )
          return;
        await backend.mutation(
          makeFunctionReference<'mutation'>('groupPrivacy:sharePaymentDetails'),
          {
            ...credentials,
            privacyRevision: ghost.privacyRevision,
            exceptionConfirmed: active,
            expectedAudience: recipients.members.map((m: { id: string }) => m.id),
            timeZone: ghost.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        );
      },
      async request(method, credentials, input, options) {
        const backend = await runtime();
        await backend.ensureGroups();
        // Preparing mints the capabilities a group's new credentials are made from.
        if (method === 'prepareCreate')
          return backend.mutation(
            makeFunctionReference<'mutation'>('groupPrivacy:prepareCreate'),
            {},
          );
        if (method === 'create')
          return backend.mutation(makeFunctionReference<'mutation'>('groupPrivacy:create'), {
            ...JSON.parse(JSON.stringify(input ?? {})),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          });
        if (method === 'prepareJoin') {
          if (!credentials) throw Error('Choose a group first.');
          return backend.mutation(
            makeFunctionReference<'mutation'>('groupPrivacy:prepareJoin'),
            credentials,
          );
        }
        if (!credentials) throw Error('Choose a group first.');
        if (method === 'snapshot')
          return backend.query(
            makeFunctionReference<'query', Credentials, QueueSnapshot>('groupPrivacy:snapshot'),
            credentials,
          );
        const ghost = await backend.query(makeFunctionReference<'query'>('social:ghost'), {});
        const active = ghost.mode !== 'off' && (ghost.until === null || ghost.until > Date.now());
        const queued = method === 'apply';
        const stale =
          queued &&
          (input as QueueOperation[]).some(
            (op) =>
              op.privacyRevision !== ghost.privacyRevision ||
              !op.occurredAt ||
              op.occurredAt < Date.now() - 300000,
          );
        const restrictive = reducesDisclosure(method, input);
        // Passive bookkeeping remains private under Ghost; queued structural changes
        // stay saved until the user explicitly opens the review action.
        const passive =
          queued &&
          (input as QueueOperation[]).every(
            (op) =>
              op.type === 'drink' ||
              (op.type === 'patch' && Object.keys(op.patch || {}).every((key) => key === 'note')),
          );
        const needsReview = !restrictive && (active || stale);
        let audience: string[] | undefined;
        let approved = false;
        if (needsReview && (!passive || options?.review)) {
          if (queued && !options?.review)
            throw Error('Review group sharing before sending these saved changes.');
          const recipients = await backend.query(
            makeFunctionReference<'query'>('groupPrivacy:audience'),
            credentials,
          );
          approved = await confirm({
            names: recipients.members.map((m: { name: string }) => m.name),
            actions: actions(method, input),
            ghost: active,
          });
          if (!approved) throw Error('Sharing cancelled. Your changes remain saved.');
          audience = recipients.members.map((m: { id: string }) => m.id);
        }
        const result = await backend.mutation(
          makeFunctionReference<'mutation'>('groupPrivacy:perform'),
          {
            ...credentials,
            method,
            ...(input === undefined ? {} : { input: JSON.parse(JSON.stringify(input)) }),
            privacyRevision: ghost.privacyRevision,
            exceptionConfirmed: active && approved,
            reviewChanges: approved,
            ...(audience ? { expectedAudience: audience } : {}),
            timeZone: ghost.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        );
        if (
          method === 'member' ||
          method === 'viewShare' ||
          method === 'deleteMembership' ||
          (method === 'safety' && (input as { action?: string } | undefined)?.action === 'report')
        )
          return result;
        // Every other change is followed by a snapshot read outside the write.
        return backend.query(
          makeFunctionReference<'query', Credentials, QueueSnapshot>('groupPrivacy:snapshot'),
          credentials,
        );
      },
      subscribe(credentials, changed, connection, error) {
        let active = true;
        let stop: (() => void) | undefined;
        connection(false);
        void runtime()
          .then(async (backend) => {
            await backend.ensureGroups();
            if (!active) return;
            stop = backend.watch(
              makeFunctionReference<'query', Credentials, QueueSnapshot>('groupPrivacy:snapshot'),
              credentials,
              (value) => {
                connection(true);
                changed(value);
              },
              (value) => {
                connection(false);
                error(value);
              },
              (connected) => {
                if (active) connection(connected);
              },
            );
          })
          .catch((value) => {
            if (active) error(value instanceof Error ? value : new Error('Connection unavailable'));
          });
        return () => {
          active = false;
          stop?.();
        };
      },
    });
    return () => {
      alive = false;
      pending.current?.finish(false);
      configureGroupSocial();
    };
  }, [connect]);
  if (!review) return null;
  return (
    <Modal visible animationType="slide" onRequestClose={() => review.finish(false)}>
      <ModalSafeAreaProvider>
        <SafeAreaView className="flex-1 bg-background">
          <ScrollView contentContainerStyle={{ padding: 24, gap: 16 }}>
            <Text className="text-xl font-semibold">{t('Review group sharing')}</Text>
            <Text>
              {t(
                review.ghost
                  ? 'Ghost mode stays on. Only these selected changes will be shared with this group.'
                  : 'These saved changes need fresh approval before sharing.',
              )}
            </Text>
            <Text className="font-semibold">{t('Audience')}</Text>
            <Text>{review.names.join(' · ') || t('No other members')}</Text>
            {review.actions.map((action, index) => (
              <Text key={index}>{t(action)}</Text>
            ))}
            <View className="gap-3">
              <Button onPress={() => review.finish(true)}>
                <Text>{t('Share selected changes')}</Text>
              </Button>
              <Button variant="outline" onPress={() => review.finish(false)}>
                <Text>{t('Keep on this device')}</Text>
              </Button>
            </View>
          </ScrollView>
        </SafeAreaView>
      </ModalSafeAreaProvider>
    </Modal>
  );
}
