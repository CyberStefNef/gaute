import type { Catalogue } from '../../src/lib/domain';
import {
  ContributionError,
  applySubmission,
  revision,
  type CatalogueContributions,
} from './catalogue-contributions';

/**
 * Publishes one approved submission. The caller serializes publications and
 * supplies the active catalogue and the step that makes the next one live.
 */
export async function publishSubmission(options: {
  store: CatalogueContributions;
  id: string;
  actorId: string;
  active: () => Catalogue | Promise<Catalogue>;
  activate: (next: Catalogue) => Promise<void>;
}) {
  const { store, id } = options;
  const actor = store.authenticateActor(options.actorId);
  store.publisher(actor);
  const row = store.get(actor, id);
  if (row.status === 'published') return row;
  if (!['approved', 'publishing'].includes(String(row.status)))
    throw new ContributionError('Only approved submissions can be published.', 409);
  const current = await options.active();
  const existing = current.venues.find((v) => v.id === row.payload.venue.id);
  if (
    row.status === 'publishing' &&
    existing &&
    revision(existing) === revision(row.payload.venue)
  ) {
    // Catalogue activation succeeded but its response/SQLite receipt was lost.
    return store.recordPublished(actor, id, true);
  }
  let next;
  try {
    next = applySubmission(current, row.payload);
  } catch (error) {
    if (error instanceof ContributionError && error.status === 409) {
      store.db
        .prepare("UPDATE contributions SET status='conflict',last_error=? WHERE id=?")
        .run(error.message, id);
      store.audit(actor.id, 'publication-conflict', id);
    }
    throw error;
  }
  store.db
    .prepare("UPDATE contributions SET status='publishing',last_error=NULL WHERE id=?")
    .run(id);
  try {
    await options.activate(next);
  } catch (error) {
    store.db
      .prepare('UPDATE contributions SET last_error=? WHERE id=?')
      .run('Publication failed; retry with the same submission ID.', id);
    // Keep 'publishing': rerun checks the actual active venue before retrying.
    throw error;
  }
  return store.recordPublished(actor, id);
}
