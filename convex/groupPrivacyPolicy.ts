import { makeFunctionReference } from 'convex/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { blocked } from './socialPolicy';
import { sharingEnabled } from './sharingPolicy';
import { resolveSocialNight } from '../src/lib/social-night';
import { QueueError } from './error';
export type GroupFieldMark = {
  at: number;
  privacyRevision: number;
  shareRevision: number;
  exception: boolean;
  private: boolean;
  audience?: string[];
  expiresAt?: number;
  liveStatusRevision?: number;
};
export type GroupCounterRun = GroupFieldMark & { value: number };
export type GroupPublication = {
  fields: Record<string, GroupFieldMark>;
  counts: Record<string, GroupCounterRun[]>;
};
export async function groupPrivacyPolicy(
  ctx: Pick<QueryCtx, 'db'>,
  groupId: Id<'groups'>,
  viewerMember?: string,
  authenticatedViewer?: Id<'people'>,
) {
  const links = await ctx.db
    .query('personGroupLinks')
    .withIndex('group', (q) => q.eq('groupId', groupId))
    .take(51);
  if (links.length > 50) throw new QueueError(409, 'Group privacy needs reconciliation.');
  const byMember = new Map(links.map((link) => [link.memberId, link]));
  const viewer =
    authenticatedViewer ?? (viewerMember ? byMember.get(viewerMember)?.personId : undefined);
  const viewerIsMember = Boolean(viewer && links.some((link) => link.personId === viewer));
  const people = new Map<
    string,
    {
      person: Doc<'people'> | null;
      policy: Doc<'socialPolicies'> | null;
      blocked: boolean;
      cutoff: number;
    }
  >();
  // These reads belong to one transaction snapshot. Independent members and
  // policy tables need not wait on one another; bound the fan-out for large groups.
  const personIds = [...new Set(links.map((link) => link.personId))];
  for (let offset = 0; offset < personIds.length; offset += 8) {
    await Promise.all(
      personIds.slice(offset, offset + 8).map(async (personId) => {
        const [person, policy, cutoff, isBlocked] = await Promise.all([
          ctx.db.get(personId),
          ctx.db
            .query('socialPolicies')
            .withIndex('owner', (q) => q.eq('ownerId', personId))
            .unique(),
          viewer
            ? ctx.db
                .query('personDisclosureCutoffs')
                .withIndex('pair', (q) => q.eq('ownerId', personId).eq('viewerId', viewer))
                .unique()
            : null,
          viewer ? blocked(ctx, viewer, personId) : false,
        ]);
        people.set(personId, {
          person,
          policy,
          blocked: isBlocked,
          cutoff: cutoff?.shareRevision ?? -1,
        });
      }),
    );
  }
  function identityVisible(memberId: string) {
    const link = byMember.get(memberId);
    if (!link) return true;
    const policy = people.get(link.personId)!;
    return (
      viewer === link.personId ||
      Boolean(
        policy.person &&
        policy.person.deletedAt === undefined &&
        policy.person.mergingAt === undefined &&
        !policy.blocked,
      )
    );
  }
  function allowed(memberId: string, mark?: GroupFieldMark, asOther = false) {
    const link = byMember.get(memberId);
    if (!link) return true;
    if (mark?.expiresAt !== undefined && mark.expiresAt <= Date.now()) return false;
    if (viewer === link.personId && !asOther) return true;
    const { person, policy, blocked, cutoff } = people.get(link.personId)!;
    if (
      !viewer ||
      !viewerIsMember ||
      !sharingEnabled() ||
      !person ||
      person.deletedAt !== undefined ||
      person.mergingAt !== undefined ||
      person.suspendedAt !== undefined ||
      blocked ||
      mark?.private
    )
      return false;
    const ghost =
      policy?.ghost !== undefined &&
      policy.ghost !== 'off' &&
      (policy.ghostUntil === undefined || policy.ghostUntil > Date.now());
    if (!mark)
      return (
        !ghost &&
        !policy?.groupHiddenPeriods?.length &&
        cutoff < 0 &&
        person.publicCutoff === undefined
      );
    if (mark.privacyRevision < 0) return allowed(memberId);
    if (mark.shareRevision <= Math.max(cutoff, person.publicCutoff ?? -1)) return false;
    const exception =
      mark.exception &&
      Boolean(mark.audience?.some((id) => byMember.get(id)?.personId === viewer)) &&
      mark.privacyRevision >= (policy?.lastRestrictionRevision ?? Infinity);
    if (ghost && !exception) return false;
    return (
      exception ||
      !policy?.groupHiddenPeriods?.some(
        (range) =>
          range.startsAt <= mark.at &&
          (mark.at < range.endsAt ||
            (mark.at === range.endsAt &&
              mark.privacyRevision < (policy.lastRestrictionRevision ?? 0))),
      )
    );
  }
  const fields = (memberId: string) =>
    (byMember.get(memberId)?.publication as GroupPublication | undefined)?.fields ?? {};
  function field(memberId: string | undefined, cell: string) {
    if (
      memberId &&
      byMember.has(memberId) &&
      (cell === 'member:presence' || cell === 'member:travel' || cell.startsWith('notification:'))
    ) {
      const current = people.get(byMember.get(memberId)!.personId)!.person?.liveStatusRevision ?? 0;
      if ((fields(memberId)[cell]?.liveStatusRevision ?? 0) < current) return false;
    }
    if (
      memberId &&
      byMember.has(memberId) &&
      !fields(memberId)[cell] &&
      (cell === 'member:presence' || cell === 'member:travel' || cell.startsWith('notification:'))
    )
      return false;
    return !memberId || allowed(memberId, fields(memberId)[cell]);
  }
  /** What other members can see of a viewer's own field; never widens what they receive. */
  function sharedWithOthers(memberId: string, cell: string) {
    const mark = fields(memberId)[cell];
    return Boolean(mark?.exception) || allowed(memberId, mark, true);
  }
  function count(memberId: string, itemId: string, raw: number) {
    const link = byMember.get(memberId);
    if (!link || viewer === link.personId) return raw;
    const runs = (link.publication as GroupPublication).counts?.[itemId];
    if (!runs) return allowed(memberId) ? raw : 0;
    return runs.filter((run) => allowed(memberId, run)).reduce((sum, run) => sum + run.value, 0);
  }
  function global(cell: string) {
    const authors = links.filter((link) => (link.publication as GroupPublication).fields?.[cell]);
    const latest = authors.sort(
      (a, b) =>
        (b.publication as GroupPublication).fields[cell].at -
        (a.publication as GroupPublication).fields[cell].at,
    )[0];
    if (latest) return field(latest.memberId, cell);
    return links.every((link) => allowed(link.memberId));
  }
  return {
    links: byMember,
    viewer,
    field,
    sharedWithOthers,
    count,
    global,
    identityVisible,
    allowed,
  };
}
export async function stampGroupPublication(
  ctx: MutationCtx,
  link: Doc<'personGroupLinks'>,
  person: Doc<'people'>,
  fields: string[],
  counts: { itemId: string; previous: number; next: number }[],
  exception: boolean,
  privateOnly: boolean,
  audience: string[],
  timeZone: string,
) {
  const shareRevision = person.shareRevision + 1;
  const mark: GroupFieldMark = {
    at: Date.now(),
    privacyRevision: person.privacyRevision,
    shareRevision,
    exception,
    private: privateOnly,
    ...(exception ? { audience } : {}),
  };
  const publication: GroupPublication = structuredClone(link.publication);
  for (const field of fields)
    publication.fields[field] =
      field === 'member:presence' ||
      field === 'member:travel' ||
      field === 'group:travel' ||
      field === 'group:venue' ||
      field.startsWith('notification:')
        ? {
            ...mark,
            liveStatusRevision: person.liveStatusRevision ?? 0,
            expiresAt: resolveSocialNight(Date.now(), timeZone).expiresAt,
          }
        : mark;
  if (Object.keys(publication.fields).length > 1200)
    throw new QueueError(409, 'Group publication limit reached. Start a new evening.');
  for (const change of counts) {
    const runs =
      publication.counts[change.itemId] ??
      (change.previous
        ? [
            {
              ...mark,
              at: 0,
              privacyRevision: -1,
              shareRevision: -1,
              exception: false,
              private: false,
              value: change.previous,
            },
          ]
        : []);
    let difference = change.next - change.previous;
    if (difference > 0 && !privateOnly) {
      const previous = runs.at(-1);
      if (
        previous &&
        previous.privacyRevision === mark.privacyRevision &&
        previous.exception === mark.exception &&
        JSON.stringify(previous.audience) === JSON.stringify(mark.audience) &&
        !previous.private
      )
        previous.value += difference;
      else runs.push({ ...mark, value: difference });
    } else if (difference < 0) {
      while (difference < 0 && runs.length) {
        const latest = runs.at(-1)!;
        const removed = Math.min(latest.value, -difference);
        latest.value -= removed;
        difference += removed;
        if (!latest.value) runs.pop();
      }
    }
    // Raw owner bookkeeping remains intact; bounded disclosure runs may be a partial view.
    publication.counts[change.itemId] = runs.slice(-64);
  }
  const nextExpiryAt = Object.values(publication.fields)
    .flatMap((field) => (field.expiresAt && field.expiresAt > Date.now() ? [field.expiresAt] : []))
    .sort((a, b) => a - b)[0];
  await ctx.db.patch(link._id, { publication, nextExpiryAt });
  if (nextExpiryAt && nextExpiryAt !== link.nextExpiryAt)
    await ctx.scheduler.runAt(
      nextExpiryAt,
      makeFunctionReference<'mutation'>('groupPrivacy:expire'),
      {},
    );
  await ctx.db.patch(person._id, { shareRevision });
}
