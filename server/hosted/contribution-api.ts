import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  CatalogueContributions,
  ContributionError,
  applySubmission,
  revision,
} from './catalogue-contributions';
import type { Catalogue } from '../../src/lib/domain';

export function contributionAPI(options: {
  store: () => CatalogueContributions;
  catalogue: () => Catalogue;
  publish?: (id: string, actorId: string) => Promise<unknown>;
}) {
  const api = new Hono();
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
    options.store().authenticate(c.req.header('Authorization'));
    await next();
  });
  const actor = (header: string | undefined) => options.store().authenticate(header);
  api.get('/me', (c) => c.json(actor(c.req.header('Authorization'))));
  api.get('/cities', (c) => c.json(options.catalogue().cities));
  api.get('/venues', (c) => {
    const city = c.req.query('city'),
      q = (c.req.query('q') ?? '').toLowerCase().slice(0, 200);
    const found = options
      .catalogue()
      .venues.filter(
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
  api.get('/venues/:id', (c) => {
    const venue = options.catalogue().venues.find((v) => v.id === c.req.param('id'));
    if (!venue) throw new ContributionError('Venue not found.', 404);
    return c.json({ venue, revision: revision(venue) });
  });
  api.post('/validate', async (c) => {
    const catalogue = options.catalogue(),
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
  api.post('/submissions', async (c) =>
    c.json(
      options
        .store()
        .submit(
          actor(c.req.header('Authorization')),
          options.catalogue(),
          await c.req.json(),
          c.req.header('Idempotency-Key') ?? '',
        ),
      201,
    ),
  );
  api.get('/submissions', (c) =>
    c.json(options.store().list(actor(c.req.header('Authorization')), c.req.query('status'))),
  );
  api.get('/submissions/:id', (c) =>
    c.json(options.store().get(actor(c.req.header('Authorization')), c.req.param('id'))),
  );
  api.post('/submissions/:id/review', async (c) => {
    const value = await c.req.json();
    return c.json(
      options
        .store()
        .review(
          actor(c.req.header('Authorization')),
          c.req.param('id'),
          value?.decision,
          value?.note,
        ),
    );
  });
  let publishing = false;
  api.post('/submissions/:id/publish', async (c) => {
    const user = actor(c.req.header('Authorization'));
    options.store().reviewer(user);
    options.store().get(user, c.req.param('id'));
    if (!options.publish)
      throw new ContributionError('Publication is not configured on this server.', 503);
    if (publishing)
      throw new ContributionError(
        'A publication is running. Retry with the same submission ID.',
        409,
      );
    publishing = true;
    try {
      return c.json(await options.publish(c.req.param('id'), user.id));
    } finally {
      publishing = false;
    }
  });
  api.post('/credentials', async (c) => {
    const user = actor(c.req.header('Authorization'));
    options.store().reviewer(user);
    const value = await c.req.json();
    return c.json(options.store().issue(user.id, value?.name, value?.role), 201);
  });
  api.get('/credentials', (c) => {
    const user = actor(c.req.header('Authorization'));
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
    options.store().reviewer(actor(c.req.header('Authorization')));
    return c.json(
      options
        .store()
        .db.prepare('SELECT * FROM contribution_audit ORDER BY id DESC LIMIT 200')
        .all(),
    );
  });
  api.post('/credentials/:id/revoke', (c) => {
    options.store().revoke(actor(c.req.header('Authorization')), c.req.param('id'));
    return c.json({ revoked: true });
  });
  return api;
}
