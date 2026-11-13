import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { makeFunctionReference } from 'convex/server';
import { database } from './convex-fixture';
import { withEnv } from './test-env';
import { ensurePerson } from '../convex/personIdentity';
import { SharedQueue } from '../convex/model';
import { authComponent } from '../convex/auth';
import { GameFailure, runGame } from '../convex/gameSandbox';
import { vendorQuickjs } from '../scripts/vendor-quickjs.mjs';
import { verifyCatalogue, CATALOGUE_PUBLIC_KEY } from '../convex/gameCatalogue';
import { parseCatalogue, type CatalogueGame } from '../convex/gameCatalogueParse';
import { GAME_LIMITS } from '../convex/gameLimits';
import { fixtureGame } from './fixtures/game';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import messages from '../src/locales/messages.json';
import { END_REASONS, MODE_LABELS } from '../src/lib/games';
import type { Id } from '../convex/_generated/dataModel';

const views = (outcome: Awaited<ReturnType<typeof runGame>>) => {
  assert.ok(outcome.ok && 'views' in outcome);
  return Object.fromEntries(Object.entries(outcome.views).map(([k, v]) => [k, JSON.parse(v)]));
};
const game = (body: string) =>
  `__gaute.defineGame({ setup: () => ({}), actions: { go: (state) => { ${body} } }, view: (s) => s });`;
const act = (logic: string, action = 'go', state = '{}') =>
  runGame(logic, {
    op: 'action',
    mode: 'phones',
    state,
    players: ['p1'],
    playerId: 'p1',
    action,
    payload: null,
    seed: 1,
  });

test('the committed Convex QuickJS loader matches the locked package', () => {
  assert.equal(vendorQuickjs({ check: true }), true);
});

const catalogueJson = (games: CatalogueGame[]) =>
  JSON.stringify({ format: 1, commit: 'abc', games });

test('only catalogues signed by the games repository key are accepted', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const body = Buffer.from(catalogueJson([fixtureGame()]));
  const signature = sign(null, body, privateKey).toString('base64');
  assert.equal(verifyCatalogue(body, signature, key), true);
  const tampered = Buffer.from(body);
  tampered[40] ^= 1;
  assert.equal(verifyCatalogue(tampered, signature, key), false);
  assert.equal(verifyCatalogue(body, 'not a signature', key), false);
  // A signature by another key never verifies against the production key.
  assert.equal(verifyCatalogue(body, signature), false);
  assert.equal(Buffer.from(CATALOGUE_PUBLIC_KEY, 'base64').length, 44);
});

test('catalogue entries are validated even when signed', () => {
  assert.equal(parseCatalogue(catalogueJson([fixtureGame()])).games[0].slug, 'secret-word');
  for (const bad of [
    fixtureGame({ slug: 'Bad Slug' }),
    fixtureGame({ modes: ['online' as never] }),
    fixtureGame({ players: { min: 1, max: 4 } }),
    fixtureGame({ hash: 'x' }),
    fixtureGame({ logic: 'x'.repeat(GAME_LIMITS.logicBytes + 1) }),
  ])
    assert.throws(() => parseCatalogue(catalogueJson([bad])), /Catalogue entry 0/);
  assert.throws(() => parseCatalogue(catalogueJson([fixtureGame(), fixtureGame()])), /duplicate/);
  assert.throws(() => parseCatalogue('{"format":2,"games":[]}'), /Unsupported/);
});

test('every game message the app or server can show has a Norwegian translation', () => {
  const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const literals = (code: string) => [...code.matchAll(/'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]);
  const shown = [
    ...Object.values(MODE_LABELS),
    ...Object.values(END_REASONS),
    // Server rejections reach players through t().
    ...[...read('convex/games.ts').matchAll(/ConvexError\('([^']+)'\)|reason: '([^']+)'/g)].map(
      (m) => m[1] ?? m[2],
    ),
    ...['src/app/games.tsx', 'src/app/play.tsx', 'src/components/game-host.tsx'].flatMap((file) =>
      [...read(file).matchAll(/\bt\(([^()]*)\)/g)].flatMap((m) => literals(m[1])),
    ),
  ];
  const missing = [...new Set(shown)].filter((key) => !Object.hasOwn(messages, key));
  assert.deepEqual(missing, []);
});

test('the sandbox stops runaway logic and exposes no clock, network or host objects', async () => {
  await assert.rejects(act(game('for (;;) {}')), (error) => error instanceof GameFailure);
  await assert.rejects(
    act(game(`state.big = 'x'.repeat(${GAME_LIMITS.stateBytes});`)),
    /state exceeds its size limit/,
  );
  assert.deepEqual(await act(game("__gaute.invalid('Not now');")), {
    ok: false,
    reason: 'Not now',
  });
  for (const action of ['constructor', 'toString', 'missing'])
    assert.deepEqual(await act(game(''), action), { ok: false, reason: 'Unknown action' });
  const probe = views(
    await act(
      game(
        'state.found = [typeof Date, typeof fetch, typeof require, typeof process, typeof setTimeout, typeof WebAssembly].join();',
      ),
    ),
  );
  assert.equal(probe.p1.found, 'undefined,undefined,undefined,undefined,undefined,undefined');
});

async function groupFixture(context: TestContext) {
  withEnv(context, {
    GAUTE_SHARING_PAUSED: undefined,
    GAUTE_GAMES_BLOCKED: undefined,
    GAUTE_RESTORE_MODE: undefined,
    GAUTE_PRIVATE_DATA_KEYS: JSON.stringify({
      active: 'test',
      keys: { test: Buffer.alloc(32, 7).toString('base64') },
    }),
  });
  const { t, queue } = database();
  const publish = async (game: CatalogueGame, slugs = [game.slug]) => {
    await t.mutation(makeFunctionReference<'mutation'>('gameCatalogueStore:importGame'), { game });
    await t.mutation(makeFunctionReference<'mutation'>('gameCatalogueStore:finish'), {
      digest: game.hash,
      commit: 'test',
      slugs,
    });
  };
  await publish(fixtureGame());
  context.mock.method(
    authComponent,
    'getAuthUser',
    async (ctx: any) => ({ _id: (await ctx.auth.getUserIdentity()).subject }) as never,
  );
  const names = ['Alice', 'Bob', 'Carol', 'Dan'] as const;
  const people = await t.run((ctx) => Promise.all(names.map((name) => ensurePerson(ctx, name))));
  const host = await queue.create('Alice');
  const tokens: Record<string, string> = { Alice: host.memberToken };
  for (const name of names.slice(1))
    tokens[name] = (
      (await queue.member(host.token, { name })) as { memberToken: string }
    ).memberToken;
  await t.run(async (ctx) => {
    for (const [i, name] of names.entries())
      await new SharedQueue(ctx).linkPerson(
        host.token,
        tokens[name],
        (await ctx.db.get(people[i]))!,
      );
  });
  const as = (name: (typeof names)[number]) => {
    const client = t.withIdentity({ subject: name });
    const base = { token: host.token, memberToken: tokens[name] };
    return {
      current: () =>
        client.query(makeFunctionReference<'query'>('games:current'), base) as Promise<any>,
      call: (fn: string, args: Record<string, unknown> = {}) =>
        client.action(makeFunctionReference<'action'>(`games:${fn}`), {
          ...base,
          ...args,
        }) as Promise<any>,
      /** What the guarded action captures before an operation. */
      pinned: (sessionId?: string) =>
        client.query(makeFunctionReference<'query'>('games:pinned'), {
          ...base,
          ...(sessionId ? { sessionId } : {}),
        }) as Promise<{ sessionId: string; game: string; hash: string } | null>,
      /** What the guarded action records when the mutation aborted at Convex's limit. */
      failed: (target: { sessionId: string; game: string; hash: string }) =>
        client.mutation(makeFunctionReference<'mutation'>('games:failed'), { ...base, ...target }),
    };
  };
  return { t, queue, host, tokens, as, publish };
}

test('a group plays a hidden-role game with private views, departures and evening scoping', async (context) => {
  const { t, queue, host, tokens, as } = await groupFixture(context);
  const [alice, bob, carol, dan] = [as('Alice'), as('Bob'), as('Carol'), as('Dan')];
  assert.equal(await bob.current(), null);
  const sessionId: Id<'gameSessions'> = await alice.call('open', {
    game: 'secret-word',
    locale: 'en',
  });
  await assert.rejects(alice.call('open', { game: 'secret-word', locale: 'en' }), /already open/);
  assert.equal((await bob.current()).canJoin, true);
  await assert.rejects(alice.call('start', { sessionId }), /More players are needed/);
  for (const player of [bob, carol, dan]) await player.call('join', { sessionId });
  await assert.rejects(bob.call('start', { sessionId }), /Only the host/);
  await alice.call('start', { sessionId });

  const seen = await Promise.all([alice, bob, carol, dan].map((p) => p.current()));
  assert.deepEqual(
    seen.map((s) => s.players.map((p: any) => p.name)),
    Array(4).fill(['Alice', 'Bob', 'Carol', 'Dan']),
  );
  const oddIndex = seen.findIndex((s) => s.view.role === 'imposter');
  assert.ok(oddIndex >= 0 && seen.filter((s) => s.view.role === 'imposter').length === 1);
  assert.equal(seen[oddIndex].view.word, null);
  // The authoritative state never reaches clients; only per-player views do.
  assert.ok(seen.every((s) => !('state' in s) && s.view.reveal === null));

  assert.deepEqual(
    await alice.call('act', { sessionId, action: 'vote', payload: { target: 'p2' } }),
    {
      ok: false,
      reason: 'Voting is not open.',
    },
  );
  assert.deepEqual(await bob.call('act', { sessionId, action: 'startVote' }), {
    ok: true,
    version: 2,
  });
  assert.equal((await carol.current()).view.phase, 'vote');

  // Using another member's group credential is refused.
  await assert.rejects(
    t.withIdentity({ subject: 'Bob' }).query(makeFunctionReference<'query'>('games:current'), {
      token: host.token,
      memberToken: tokens.Alice,
    }),
    /own group identity/,
  );

  // Leaving tonight removes Dan from the game at the next action; three players remain.
  await queue.lifecycle(
    host.token,
    { action: 'leave', eveningRevision: 1 },
    { memberToken: tokens.Dan },
  );
  await alice.call('act', { sessionId, action: 'reveal' }).catch(() => null);
  const afterDan = await alice.current();
  assert.equal(afterDan.status, 'playing');
  assert.equal(afterDan.players.find((p: any) => p.name === 'Dan').left, true);
  assert.equal(
    (await t.run((ctx) => ctx.db.query('gameViews').collect())).length,
    3,
    'a departed player keeps no view',
  );

  // Below the minimum the game ends for everyone.
  await carol.call('leave', { sessionId });
  const ended = await alice.current();
  assert.equal(ended.status, 'ended');
  assert.equal(ended.endedReason, 'players');
  assert.deepEqual(await bob.call('act', { sessionId, action: 'startVote' }), {
    ok: false,
    reason: 'This game is not running for you.',
  });

  // A new evening hides the old game.
  await queue.lifecycle(
    host.token,
    { action: 'end', eveningRevision: 1 },
    { memberToken: tokens.Alice },
  );
  assert.equal(await alice.current(), null);
  await assert.rejects(bob.call('act', { sessionId, action: 'startVote' }), /no longer available/);
});

test('deleting a member removes the games they played, and finished games are swept', async (context) => {
  const { t, queue, host, tokens, as } = await groupFixture(context);
  const [alice, bob, carol] = [as('Alice'), as('Bob'), as('Carol')];
  const sessionId = await alice.call('open', { game: 'secret-word', locale: 'nb' });
  for (const player of [bob, carol]) await player.call('join', { sessionId });
  await alice.call('start', { sessionId });
  assert.ok(['imposter', 'crew'].includes((await bob.current()).view.role));
  await queue.deleteMembership(host.token, { memberToken: tokens.Bob });
  assert.equal((await t.run((ctx) => ctx.db.query('gameSessions').collect())).length, 0);
  assert.equal((await t.run((ctx) => ctx.db.query('gameViews').collect())).length, 0);

  const next = await alice.call('open', { game: 'secret-word', locale: 'en' });
  await alice.call('end', { sessionId: next });
  // Many older, still-active games must not keep a finished one from being swept.
  const retained = await t.run(async (ctx) => {
    const session = (await ctx.db.get(next as Id<'gameSessions'>))!;
    const { _id, _creationTime, ...fields } = session;
    const ids = [];
    for (let i = 0; i < 60; i++)
      ids.push(
        await ctx.db.insert('gameSessions', {
          ...fields,
          status: 'lobby',
          endedReason: undefined,
          updatedAt: Date.now() - 3 * 3600000 - i,
        }),
      );
    await ctx.db.patch(next, { updatedAt: Date.now() - 2 * 3600000 });
    return ids;
  });
  await t.mutation(makeFunctionReference<'mutation'>('games:sweep'), {});
  const left = await t.run((ctx) => ctx.db.query('gameSessions').collect());
  assert.equal(left.length, retained.length);
  assert.ok(left.every((session) => session.status === 'lobby'));
});

test('paused sharing and suspended accounts cannot start games or play', async (context) => {
  const { t, as } = await groupFixture(context);
  const [alice, bob, carol] = [as('Alice'), as('Bob'), as('Carol')];
  const sessionId = await alice.call('open', { game: 'secret-word', locale: 'en' });
  for (const player of [bob, carol]) await player.call('join', { sessionId });
  withEnv(context, { GAUTE_SHARING_PAUSED: '1' });
  await assert.rejects(alice.call('start', { sessionId }), /Sharing is temporarily unavailable/);
  withEnv(context, { GAUTE_SHARING_PAUSED: undefined });
  await alice.call('start', { sessionId });
  await t.run(async (ctx) => {
    const binding = await ctx.db
      .query('personAuthBindings')
      .withIndex('authUser', (q) => q.eq('authUserId', 'Bob'))
      .unique();
    await ctx.db.patch(binding!.personId, { suspendedAt: Date.now() });
  });
  await assert.rejects(bob.call('act', { sessionId, action: 'startVote' }), /Sharing is suspended/);
  assert.equal((await bob.current()).view.phase, 'clues');
});

test('a version that keeps failing hard is suspended until a new one is published', async (context) => {
  const { t, as, publish } = await groupFixture(context);
  const [alice, bob, carol] = [as('Alice'), as('Bob'), as('Carol')];
  const catalogue = () =>
    t.query(makeFunctionReference<'query'>('games:catalogue'), {}) as Promise<{ slug: string }[]>;
  for (let failure = 1; failure <= 3; failure++) {
    const sessionId = await alice.call('open', { game: 'secret-word', locale: 'en' });
    for (const player of [bob, carol]) await player.call('join', { sessionId });
    await alice.call('start', { sessionId });
    await bob.failed((await bob.pinned(sessionId))!);
    const ended = await carol.current();
    assert.equal(ended.status, 'ended');
    assert.equal(ended.endedReason, 'failed');
    assert.equal((await catalogue()).length, failure < 3 ? 1 : 0);
  }
  await assert.rejects(alice.call('open', { game: 'secret-word', locale: 'en' }), /not available/);
  assert.equal(
    await t.query(makeFunctionReference<'query'>('games:bundle'), { game: 'secret-word' }),
    null,
  );
  // A new version is playable again.
  await publish(fixtureGame({ logic: fixtureGame().logic + '\n;' }));
  assert.deepEqual(
    (await catalogue()).map((game) => game.slug),
    ['secret-word'],
  );
  await alice.call('open', { game: 'secret-word', locale: 'en' });
});

test('a late failure report never ends the game that replaced the failed one', async (context) => {
  const { t, as } = await groupFixture(context);
  const [alice, bob, carol] = [as('Alice'), as('Bob'), as('Carol')];
  const first = await alice.call('open', { game: 'secret-word', locale: 'en' });
  for (const player of [bob, carol]) await player.call('join', { sessionId: first });
  await alice.call('start', { sessionId: first });
  // Bob's action aborted; before its report arrives the host starts over.
  const target = (await bob.pinned(first))!;
  await alice.call('end', { sessionId: first });
  const second = await alice.call('open', { game: 'secret-word', locale: 'en' });
  await bob.failed(target);
  const now = await alice.current();
  assert.equal(now.id, second);
  assert.equal(now.status, 'lobby');
  const failures = await t.run((ctx) => ctx.db.query('gameFailures').collect());
  assert.equal(failures.length, 1);
  assert.equal(failures[0].hash, target.hash);
  assert.equal(failures[0].failedAt.length, 1);
});

test('published games come from the catalogue: updates end running games, and removals and blocks unpublish', async (context) => {
  const { t, as, publish } = await groupFixture(context);
  const [alice, bob, carol] = [as('Alice'), as('Bob'), as('Carol')];
  const catalogue = () =>
    t.query(makeFunctionReference<'query'>('games:catalogue'), {}) as Promise<
      { slug: string; description: string }[]
    >;
  assert.deepEqual(
    (await catalogue()).map((game) => game.slug),
    ['secret-word'],
  );
  const code = (await t.query(makeFunctionReference<'query'>('games:bundle'), {
    game: 'secret-word',
  })) as { hash: string };
  assert.equal(code.hash, fixtureGame().hash);

  const sessionId = await alice.call('open', { game: 'secret-word', locale: 'en' });
  for (const player of [bob, carol]) await player.call('join', { sessionId });
  await alice.call('start', { sessionId });
  // Metadata-only changes apply without touching running games.
  await publish(fixtureGame({ description: 'A renamed synthetic hidden-role game.' }));
  assert.equal((await alice.current()).status, 'playing');
  assert.equal(
    (await catalogue()).find((game) => game.slug === 'secret-word')?.description,
    'A renamed synthetic hidden-role game.',
  );
  // New code replaces the version: the running game ends at once instead of mixing
  // versions, while an open lobby moves to the new version.
  await publish(fixtureGame({ logic: fixtureGame().logic + '\n;' }));
  assert.equal((await alice.current()).endedReason, 'updated');
  assert.deepEqual(await bob.call('act', { sessionId, action: 'startVote' }), {
    ok: false,
    reason: 'This game is not running for you.',
  });
  const lobby = await alice.call('open', { game: 'secret-word', locale: 'en' });
  await bob.call('join', { sessionId: lobby });
  await publish(fixtureGame({ logic: fixtureGame().logic + '\n;;' }));
  assert.equal((await alice.current()).status, 'lobby');
  await carol.call('join', { sessionId: lobby });
  await alice.call('start', { sessionId: lobby });
  assert.equal((await bob.current()).status, 'playing');

  // A block applies at once, before the next catalogue import; a running game ends
  // at its next action (or when the next import ends it).
  withEnv(context, { GAUTE_GAMES_BLOCKED: 'secret-word' });
  assert.deepEqual(await catalogue(), []);
  assert.deepEqual(await bob.call('act', { sessionId: lobby, action: 'startVote' }), {
    ok: false,
    reason: 'This game has ended.',
  });
  assert.equal((await alice.current()).endedReason, 'removed');
  await publish(fixtureGame());
  assert.deepEqual(await catalogue(), []);
  withEnv(context, { GAUTE_GAMES_BLOCKED: undefined });
  await publish(fixtureGame());
  assert.deepEqual(
    (await catalogue()).map((game) => game.slug),
    ['secret-word'],
  );

  // Unpublished games disappear.
  await publish(fixtureGame(), []);
  assert.deepEqual(await catalogue(), []);
  await assert.rejects(alice.call('open', { game: 'secret-word', locale: 'en' }), /not available/);
});

test('group prompt history survives rematches, stays private, and resets for a new evening', async (context) => {
  const { t, as, publish } = await groupFixture(context);
  await publish(
    fixtureGame({
      logic: `__gaute.defineGame({
    setup: () => ({ content: { protocol: 1, restored: false, seen: [] }, card: null }),
    actions: {
      restoreContent: (s, { playerId, payload }) => {
        if (playerId !== null || s.content.restored) __gaute.invalid('Unknown action.');
        const old = payload.seen;
        s.card = ['fixture-a', 'fixture-b'].find(id => !old.includes(id)) || old[0];
        s.content = { protocol: 1, restored: true, seen: [...old.filter(id => id !== s.card), s.card] };
      },
      finish: () => __gaute.endGame({ finished: true }),
    },
    view: s => ({ card: s.card }),
  });`,
    }),
  );
  const [alice, bob, carol] = [as('Alice'), as('Bob'), as('Carol')];
  const play = async () => {
    const sessionId = await alice.call('open', { game: 'secret-word', locale: 'en' });
    for (const p of [bob, carol]) await p.call('join', { sessionId });
    await alice.call('start', { sessionId });
    const current = await alice.current();
    assert.equal('contentHistory' in current, false);
    assert.equal('content' in current.view, false);
    assert.deepEqual(
      await bob.call('act', { sessionId, action: 'restoreContent', payload: { seen: [] } }),
      { ok: false, reason: 'Game over' },
    );
    await alice.call('act', { sessionId, action: 'finish' });
    return current.view.card;
  };
  assert.equal(await play(), 'fixture-a');
  assert.equal(await play(), 'fixture-b');
  const session = await t.run((ctx) => ctx.db.query('gameSessions').first());
  assert.deepEqual(session?.contentHistory, { 'secret-word': ['fixture-a', 'fixture-b'] });
  // A new evening cannot inherit the previous evening's prompt IDs.
  await t.run(async (ctx) => {
    const current = await ctx.db.query('gameSessions').first();
    assert.ok(current);
    await ctx.db.patch(current._id, { eveningRevision: current.eveningRevision - 1 });
  });
  assert.equal(await play(), 'fixture-a');
});

test('default host budgets accept larger games and enforce UTF-8 and combined code size', async () => {
  const larger = fixtureGame({
    logic: 'x'.repeat(300 * 1024),
    client: { script: 'x'.repeat(600 * 1024), style: '' },
  });
  assert.equal(parseCatalogue(catalogueJson([larger])).games[0].logic.length, 300 * 1024);
  assert.throws(
    () => parseCatalogue(catalogueJson([fixtureGame({ logic: 'é'.repeat(200 * 1024) })])),
    /invalid logic/,
  );
  assert.throws(
    () =>
      parseCatalogue(
        catalogueJson([
          fixtureGame({
            logic: 'x'.repeat(GAME_LIMITS.logicBytes),
            client: { script: 'x'.repeat(GAME_LIMITS.clientBytes), style: '' },
          }),
        ]),
      ),
    /combined code/,
  );
  const outcome = await runGame(
    `__gaute.defineGame({setup:()=>({text:'x'.repeat(400*1024)}),actions:{},view:s=>({text:s.text.slice(0,180*1024)})});`,
    { op: 'setup', mode: 'phones', players: ['p1', 'p2'], locale: 'en', seed: 1 },
  );
  assert.ok(outcome.ok && 'state' in outcome);
  assert.ok(outcome.state.length > 256 * 1024);
  assert.ok(outcome.views.p1.length > 64 * 1024);
  const base = {
    op: 'setup' as const,
    mode: 'phones' as const,
    players: ['p1'],
    locale: 'en',
    seed: 1,
  };
  await assert.rejects(
    runGame(
      `__gaute.defineGame({setup:()=>({text:'x'.repeat(${GAME_LIMITS.stateBytes})}),actions:{},view:()=>null});`,
      base,
    ),
    /state exceeds/,
  );
  await assert.rejects(
    runGame(
      `__gaute.defineGame({setup:()=>({}),actions:{},view:()=>({text:'x'.repeat(${GAME_LIMITS.viewBytes})})});`,
      base,
    ),
    /view exceeds/,
  );
});

test('3D games require a capable host for discovery, bundles, opening and joining', async (context) => {
  const { t, as, publish, host, tokens } = await groupFixture(context);
  const parsed = parseCatalogue(
    catalogueJson([
      fixtureGame({
        client: { script: '/* __GAUTE_SCENE3D_V1__ */', style: '' },
      }),
    ]),
  ).games[0];
  assert.equal(parsed.requiresScene3d, true);
  assert.equal(parseCatalogue(catalogueJson([fixtureGame()])).games[0].requiresScene3d, undefined);
  await publish(parsed);
  const list = makeFunctionReference<'query'>('games:catalogue');
  const code = makeFunctionReference<'query'>('games:bundle');
  assert.deepEqual(await t.query(list, {}), []);
  assert.equal(((await t.query(list, { scene3d: true })) as unknown[]).length, 1);
  assert.equal(await t.query(code, { game: parsed.slug }), null);
  assert.ok(await t.query(code, { game: parsed.slug, scene3d: true }));
  const alice = as('Alice'),
    bob = as('Bob');
  await assert.rejects(alice.call('open', { game: parsed.slug, locale: 'en' }), /Update Gaute/);
  const sessionId = await alice.call('open', { game: parsed.slug, locale: 'en', scene3d: true });
  assert.equal((await bob.current()).canJoin, false);
  const current = (await t
    .withIdentity({ subject: 'Bob' })
    .query(makeFunctionReference<'query'>('games:current'), {
      token: host.token,
      memberToken: tokens.Bob,
      scene3d: true,
    })) as { canJoin: boolean };
  assert.equal(current.canJoin, true);
  await assert.rejects(bob.call('join', { sessionId }), /Update Gaute/);
  await bob.call('join', { sessionId, scene3d: true });
  assert.equal((await bob.current()).you, 'p2');
});

test('version-pinned game actions skip the preflight query and reject a replaced bundle', async (context) => {
  const { as } = await groupFixture(context);
  const alice = as('Alice'),
    bob = as('Bob');
  const sessionId = await alice.call('open', { game: 'secret-word', locale: 'en' });
  await bob.call('join', { sessionId });
  await as('Carol').call('join', { sessionId });
  await alice.call('start', { sessionId });
  const session = await alice.current();
  const authMock = (authComponent.getAuthUser as any).mock;
  const beforeLegacy = authMock.calls.length;
  await bob.call('act', { sessionId, action: 'startVote' });
  const legacyReads = authMock.calls.length - beforeLegacy;
  const beforePinned = authMock.calls.length;
  await bob.call('act', {
    sessionId,
    bundleHash: session.bundle,
    action: 'vote',
    payload: { target: 'p1' },
  });
  assert.equal(authMock.calls.length - beforePinned, legacyReads - 1);
  await assert.rejects(
    bob.call('act', {
      sessionId,
      bundleHash: '0'.repeat(64),
      action: 'vote',
      payload: { target: 'p1' },
    }),
    /no longer available/,
  );
  assert.equal((await alice.current()).status, 'playing');
});
