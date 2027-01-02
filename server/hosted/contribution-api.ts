import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  CatalogueContributions,
  ContributionError,
  applySubmission,
  revision,
  type Contributor,
} from './catalogue-contributions';
import { githubWriter } from './github-contributor';
import type { PriceProposals } from './price-proposals';
import type { Catalogue } from '../../src/lib/domain';

export function contributionAPI(options: {
  store: () => CatalogueContributions;
  proposals: () => PriceProposals;
  catalogue: () => Catalogue | Promise<Catalogue>;
  publish?: (id: string, actorId: string) => Promise<unknown>;
  githubFetch?: typeof fetch;
}) {
  const api = new Hono<{ Variables: { actor: Contributor } }>();
  let queued = 0,
    tail = Promise.resolve();
  async function publish(id: string, user: Contributor) {
    if (!options.publish)
      throw new ContributionError('Publication is not configured on this server.', 503);
    if (queued >= 8)
      throw new ContributionError(
        'Publication queue is busy. Retry with the same request key or submission ID.',
        429,
      );
    queued++;
    const task = tail.then(() => options.publish!(id, user.id));
    tail = task.then(
      () => {},
      () => {},
    );
    try {
      return await task;
    } finally {
      queued--;
    }
  }
  api.use(
    '*',
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json({ error: 'Submission exceeds 256 KB.' }, 413),
    }),
  );
  api.onError((error, c) =>
    c.json(
      {
        error:
          error instanceof ContributionError
            ? error.message
            : 'Contribution service unavailable. Retry with the same request key.',
      },
      error instanceof ContributionError ? error.status : error instanceof SyntaxError ? 400 : 503,
    ),
  );
  api.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const authorization = c.req.header('Authorization');
    const token = authorization?.match(/^Bearer ([A-Za-z0-9_]+)$/)?.[1];
    if (!token)
      throw new ContributionError(
        'Sign in with GitHub CLI: gh auth login --hostname github.com',
        401,
      );
    const user = /^[a-f0-9]{64}$/.test(token)
      ? options.store().authenticate(authorization)
      : options.store().githubActor(await githubWriter(token, options.githubFetch));
    c.set('actor', user);
    await next();
  });
  api.get('/me', (c) => c.json(c.get('actor')));
  api.get('/cities', async (c) => c.json((await options.catalogue()).cities));
  api.get('/venues', async (c) => {
    const city = c.req.query('city'),
      q = (c.req.query('q') ?? '').toLowerCase().slice(0, 200);
    const found = (await options.catalogue()).venues.filter(
      (v) =>
        (!city || v.city === city) &&
        `${v.name} ${v.address} ${v.aliases?.join(' ') ?? ''}`.toLowerCase().includes(q),
    );
    return c.json({
      venues: found.slice(0, 50).map((v) => ({
        id: v.id,
        name: v.name,
        address: v.address,
        city: v.city,
        latitude: v.latitude,
        longitude: v.longitude,
        revision: revision(v),
        offerCount: v.offers.length,
      })),
      total: found.length,
    });
  });
  api.get('/venues/:id', async (c) => {
    const venue = (await options.catalogue()).venues.find((v) => v.id === c.req.param('id'));
    if (!venue) throw new ContributionError('Venue not found.', 404);
    return c.json({ venue, revision: revision(venue) });
  });
  api.post('/validate', async (c) => {
    const catalogue = await options.catalogue(),
      input = await c.req.json();
    const next = applySubmission(catalogue, input);
    const venue = next.venues.find((v) => v.id === input.venue.id)!;
    return c.json({
      valid: true,
      venue,
      before: catalogue.venues.find((v) => v.id === venue.id) ?? null,
      afterRevision: revision(venue),
    });
  });
  api.post('/submissions', async (c) => {
    const user = c.get('actor');
    if (user.role === 'publisher' && !options.publish)
      throw new ContributionError('Publication is not configured on this server.', 503);
    const [catalogue, input] = await Promise.all([options.catalogue(), c.req.json()]);
    const row = options
      .store()
      .submit(user, catalogue, input, c.req.header('Idempotency-Key') ?? '');
    if (user.role !== 'publisher') return c.json(row, 201);
    options.store().authorizeGithubPublication(user, row.id);
    return c.json(await publish(row.id, user), 201);
  });
  api.get('/submissions', (c) =>
    c.json(options.store().list(c.get('actor'), c.req.query('status'))),
  );
  api.get('/submissions/:id', (c) =>
    c.json(options.store().get(c.get('actor'), c.req.param('id'))),
  );
  api.post('/submissions/:id/review', async (c) => {
    const value = await c.req.json();
    return c.json(
      options.store().review(c.get('actor'), c.req.param('id'), value?.decision, value?.note),
    );
  });
  api.post('/submissions/:id/publish', async (c) => {
    const user = c.get('actor');
    options.store().publisher(user);
    const row = options.store().get(user, c.req.param('id'));
    if (user.role === 'publisher') options.store().authorizeGithubPublication(user, row.id);
    return c.json(await publish(row.id, user));
  });
  // Price suggestions from people at a bar. They never change the catalogue themselves.
  api.get('/price-proposals', (c) => {
    options.store().publisher(c.get('actor'));
    return c.json(options.proposals().pending());
  });
  api.post('/price-proposals/:id/resolve', async (c) => {
    options.store().publisher(c.get('actor'));
    const status = (await c.req.json())?.status;
    if (status !== 'verified' && status !== 'rejected')
      throw new ContributionError('Resolve a proposal as verified or rejected.');
    if (!options.proposals().resolve(c.req.param('id'), status))
      throw new ContributionError('Pending proposal not found.', 404);
    return c.json({ id: c.req.param('id'), status });
  });
  api.post('/credentials', async (c) => {
    const user = c.get('actor');
    options.store().reviewer(user);
    const value = await c.req.json();
    return c.json(options.store().issue(user.id, value?.name, value?.role), 201);
  });
  api.get('/credentials', (c) => {
    const user = c.get('actor');
    options.store().reviewer(user);
    return c.json(
      options
        .store()
        .db.prepare(
          'SELECT id,name,role,created_at,expires_at,revoked_at FROM contributors ORDER BY created_at DESC LIMIT 500',
        )
        .all(),
    );
  });
  api.get('/audit', (c) => {
    options.store().reviewer(c.get('actor'));
    return c.json(
      options
        .store()
        .db.prepare('SELECT * FROM contribution_audit ORDER BY id DESC LIMIT 200')
        .all(),
    );
  });
  api.post('/credentials/:id/revoke', (c) => {
    options.store().revoke(c.get('actor'), c.req.param('id'));
    return c.json({ revoked: true });
  });
  return api;
}
