import { v, ConvexError } from 'convex/values';
import { paginationOptsValidator, type PaginationOptions } from 'convex/server';
import { query, internalQuery, internalMutation } from './_generated/server';
import { ownerMutation as mutation } from './ownerMutation';
import type { QueryCtx } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import { readPrivateSync } from './privateSync';
import { currentPerson } from './people';

import { exportSections, type ExportSection } from '../src/lib/personal-data-export';
// Explicit allowlists: adding a server field must never add credentials or
// somebody else's private records to a future export by accident.
export async function exportPersonPage(
  ctx: Pick<QueryCtx, 'db'>,
  person: Doc<'people'>,
  section: ExportSection,
  opts: PaginationOptions,
) {
  if (opts.numItems < 1 || opts.numItems > 50)
    throw new ConvexError('Export at most 50 records per page.');
  const owner = person._id;
  if (section === 'community-consent') {
    const row = await ctx.db
      .query('communityConsent')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .unique();
    return {
      page: row ? [{ enabled: row.enabled, consentAt: row.consentAt, policy: row.policy }] : [],
      isDone: true,
      continueCursor: '',
    };
  }
  if (section === 'community-contributions') {
    const rows = await ctx.db
      .query('communityLedger')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...rows,
      page: rows.page.map((r) => ({
        visitId: r.visitId,
        venueId: r.venueId,
        occurredAt: r.occurredAt,
      })),
    };
  }
  if (section === 'private-sync') {
    const row = await readPrivateSync(ctx, owner);
    return {
      page: row.data ? [{ revision: row.revision, updatedAt: row.updatedAt, data: row.data }] : [],
      isDone: true,
      continueCursor: '',
    };
  }
  if (section === 'notification-preferences') {
    const row = await ctx.db
      .query('socialNotificationPreferences')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .unique();
    return {
      page: row ? [{ alerts: row.alerts, quiet: row.quiet, updatedAt: row.updatedAt }] : [],
      isDone: true,
      continueCursor: '',
    };
  }
  if (section === 'devices') {
    const rows = await ctx.db
      .query('personSessions')
      .withIndex('person', (q) => q.eq('personId', owner))
      .paginate(opts);
    return {
      ...rows,
      page: rows.page.map((row) => ({
        label: row.label,
        createdAt: row.createdAt,
        lastSeenAt: row.seenAt,
      })),
    };
  }
  if (section === 'profile')
    return {
      page: [
        {
          id: owner,
          name: person.displayName,
          createdAt: person.createdAt,
          updatedAt: person.updatedAt,
          sharingSuspended: person.suspendedAt !== undefined,
        },
      ],
      isDone: true,
      continueCursor: '',
    };
  if (section === 'privacy') {
    const policy = await ctx.db
      .query('socialPolicies')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .unique();
    const hidden = await ctx.db
      .query('hiddenPeriods')
      .withIndex('ownerStart', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...hidden,
      page: hidden.page.map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt })),
      ...(opts.cursor === null
        ? {
            settings: {
              ghost: policy?.ghost ?? 'off',
              until: policy?.ghostUntil ?? null,
              night: policy?.night ?? null,
            },
          }
        : {}),
    };
  }
  if (section === 'visits') {
    const result = await ctx.db
      .query('visits')
      .withIndex('ownerTime', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        id: row._id,
        venueId: row.venueId,
        venue: row.venueName,
        occurredAt: row.occurredAt,
        receivedAt: row.receivedAt,
        endedAt: row.endedAt ?? null,
        night: row.night,
        audience: row.audience,
        withdrawnAt: row.withdrawnAt ?? null,
      })),
    };
  }
  if (section === 'achievements') {
    const result = await ctx.db
      .query('achievements')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        kind: row.kind,
        value: row.value,
        nightDate: row.nightDate ?? null,
        city: row.city ?? null,
        occurredAt: row.occurredAt,
        createdAt: row.createdAt,
      })),
    };
  }
  if (section === 'achievement-links') {
    const result = await ctx.db
      .query('achievementShares')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        achievementId: row.achievementId,
        showVenues: row.showVenues,
        createdAt: row.createdAt,
        revokedAt: row.revokedAt ?? null,
      })),
    };
  }
  if (section === 'open-evenings') {
    const result = await ctx.db
      .query('openEvenings')
      .withIndex('host', (q) => q.eq('hostId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        visibility: row.visibility,
        city: row.city,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
      })),
    };
  }
  if (section === 'join-requests') {
    const result = await ctx.db
      .query('joinRequests')
      .withIndex('requester', (q) => q.eq('requesterId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        state: row.state,
        createdAt: row.createdAt,
        decidedAt: row.decidedAt ?? null,
      })),
    };
  }
  if (section === 'cheers-given' || section === 'cheers-received') {
    const result =
      section === 'cheers-given'
        ? await ctx.db
            .query('eveningCheers')
            .withIndex('cheerer', (q) => q.eq('cheererId', owner))
            .paginate(opts)
        : await ctx.db
            .query('eveningCheers')
            .withIndex('ownerNight', (q) => q.eq('ownerId', owner))
            .paginate(opts);
    // Who cheered, or whose evening it was, is the other person's data.
    return {
      ...result,
      page: result.page.map((row) => ({
        nightStartsAt: row.nightStartsAt,
        createdAt: row.createdAt,
      })),
    };
  }
  if (section === 'evening-shares') {
    const result = await ctx.db
      .query('eveningShares')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        nightStartsAt: row.nightStartsAt,
        nightExpiresAt: row.nightExpiresAt,
        createdAt: row.createdAt,
      })),
    };
  }
  if (section === 'places') {
    const result = await ctx.db
      .query('personalPlaces')
      .withIndex('ownerLast', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        venueId: row.venueId,
        venue: row.venueName,
        firstVisitAt: row.firstVisitAt,
        lastVisitAt: row.lastVisitAt,
        visits: row.visits,
        city: row.city ?? null,
      })),
    };
  }
  if (section === 'friendships-left' || section === 'friendships-right') {
    const result =
      section === 'friendships-left'
        ? await ctx.db
            .query('friendships')
            .withIndex('left', (q) => q.eq('left', owner))
            .paginate(opts)
        : await ctx.db
            .query('friendships')
            .withIndex('right', (q) => q.eq('right', owner))
            .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        otherId: row.left === owner ? row.right : row.left,
        state: row.state,
        acceptedAt: row.acceptedAt,
        updatedAt: row.updatedAt,
      })),
    };
  }
  if (section === 'blocks') {
    const result = await ctx.db
      .query('personBlocks')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        otherId: row.otherId,
        label: row.label ?? null,
        createdAt: row.createdAt,
      })),
    };
  }
  if (section === 'mutes') {
    const result = await ctx.db
      .query('personMutes')
      .withIndex('pair', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return { ...result, page: result.page.map((row) => ({ otherId: row.otherId })) };
  }
  if (section === 'friend-invitations') {
    const result = await ctx.db
      .query('friendInvites')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt ?? null,
        acceptances: row.acceptedCount ?? (row.claimedBy ? 1 : 0),
      })),
    };
  }
  if (section === 'owned-events') {
    const result = await ctx.db
      .query('privateEvents')
      .withIndex('ownerCreated', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        id: row._id,
        title: row.title,
        note: row.note,
        when: row.when,
        venueId: row.venueId ?? null,
        place: row.place ?? null,
        state: row.state,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    };
  }
  if (section === 'event-responses') {
    const result = await ctx.db
      .query('eventMembers')
      .withIndex('person', (q) => q.eq('personId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        eventId: row.eventId,
        state: row.state,
        response: row.response,
        respondedSchedule: row.respondedSchedule,
        audienceConsent: row.audienceConsent,
        placeSuggestion: row.placeSuggestion
          ? {
              place: row.placeSuggestion.place,
              venueId: row.placeSuggestion.venueId ?? null,
              updatedAt: row.placeSuggestion.updatedAt,
            }
          : null,
        joinedAt: row.joinedAt,
        reminderMinutes: row.reminderMinutes ?? null,
      })),
    };
  }
  if (section === 'groups') {
    // One group per page keeps nested, already bounded legacy records within the
    // query's read budget. Export only this member's authored content and scores.
    const result = await ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', owner))
      .paginate({ ...opts, numItems: 1 });
    const page = [];
    for (const link of result.page) {
      const [members, items, rounds, routes] = await Promise.all([
        ctx.db
          .query('members')
          .withIndex('groupKey', (q) => q.eq('groupId', link.groupId).eq('key', link.memberId))
          .unique(),
        ctx.db
          .query('items')
          .withIndex('groupKey', (q) => q.eq('groupId', link.groupId))
          .take(301),
        ctx.db
          .query('rounds')
          .withIndex('groupKey', (q) => q.eq('groupId', link.groupId))
          .take(101),
        ctx.db
          .query('routes')
          .withIndex('groupKey', (q) => q.eq('groupId', link.groupId))
          .take(21),
      ]);
      if (items.length > 300 || rounds.length > 100 || routes.length > 20)
        throw new ConvexError(
          'This group needs a larger authenticated data request. No partial export was saved.',
        );
      const group = await ctx.db.get(link.groupId);
      page.push({
        groupId: link.groupId,
        joinedAt: link.createdAt,
        name: members?.value.name ?? null,
        leftTonight: members?.value.leftTonight ?? false,
        ...(group?.metadata.nameMemberId === link.memberId && group.metadata.name
          ? { authoredGroupName: group.metadata.name }
          : {}),
        stops: items.flatMap(({ value: item }) =>
          item.createdByMemberId === link.memberId ||
          item.noteByMemberId === link.memberId ||
          item.beerCounts?.[link.memberId]
            ? [
                {
                  venueId: item.venueId,
                  venue: item.venue,
                  ...(item.createdByMemberId === link.memberId
                    ? { beer: item.beer, addedAt: item.addedAt }
                    : {}),
                  ...(item.noteByMemberId === link.memberId ? { note: item.note } : {}),
                  myCount: item.beerCounts?.[link.memberId] ?? 0,
                },
              ]
            : [],
        ),
        ratings: rounds.flatMap(({ value: round }) =>
          round.scores?.[link.memberId] === undefined
            ? []
            : [{ venue: round.venueName, score: round.scores[link.memberId] }],
        ),
        routes: routes
          .filter(({ value: route }) => route.createdByMemberId === link.memberId)
          .map(({ value: route }) => ({
            name: route.name,
            plan: route.plan,
            createdAt: route.createdAt,
          })),
        roundsPaid: group?.metadata.paymentRounds?.counts?.[link.memberId] ?? 0,
      });
    }
    return { ...result, page };
  }
  if (section === 'reports') {
    const result = await ctx.db
      .query('personReports')
      .withIndex('reporter', (q) => q.eq('reporterId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        id: row._id,
        reason: row.reason,
        details: row.details,
        createdAt: row.createdAt,
        status: row.status,
      })),
    };
  }
  if (section === 'data-requests') {
    const result = await ctx.db
      .query('personalDataRequests')
      .withIndex('owner', (q) => q.eq('ownerId', owner))
      .paginate(opts);
    return {
      ...result,
      page: result.page.map((row) => ({
        id: row._id,
        kind: row.kind,
        message: row.message,
        state: row.state,
        createdAt: row.createdAt,
        response: row.response ?? null,
        resolvedAt: row.resolvedAt ?? null,
      })),
    };
  }
  const result = await ctx.db
    .query('calendarConnections')
    .withIndex('ownerProviderState', (q) => q.eq('ownerId', owner))
    .paginate(opts);
  return {
    ...result,
    page: result.page.map((row) => ({
      provider: row.provider,
      state: row.state,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      disconnectPolicy: row.disconnectPolicy ?? null,
    })),
  };
}
export const page = query({
  args: {
    section: v.union(...exportSections.map((section) => v.literal(section))),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) =>
    exportPersonPage(ctx, await currentPerson(ctx), args.section, args.paginationOpts),
});

export const request = mutation({
  args: {
    operationId: v.string(),
    kind: v.union(v.literal('access'), v.literal('correction')),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const person = await currentPerson(ctx);
    if (
      !/^[A-Za-z0-9_-]{16,120}$/.test(args.operationId) ||
      !args.message.trim() ||
      args.message.length > 1000
    )
      throw new ConvexError('Describe your data request in 1–1000 characters.');
    const old = await ctx.db
      .query('personalDataRequests')
      .withIndex('operation', (q) =>
        q.eq('ownerId', person._id).eq('operationId', args.operationId),
      )
      .unique();
    if (old) {
      if (old.kind !== args.kind || old.message !== args.message.trim())
        throw new ConvexError('Request identifier already used.');
      return old._id;
    }
    const recent = await ctx.db
      .query('personalDataRequests')
      .withIndex('owner', (q) =>
        q.eq('ownerId', person._id).gte('createdAt', Date.now() - 86_400_000),
      )
      .take(5);
    if (recent.length >= 5) throw new ConvexError('You can submit five data requests per day.');
    return ctx.db.insert('personalDataRequests', {
      ownerId: person._id,
      operationId: args.operationId,
      kind: args.kind,
      message: args.message.trim(),
      state: 'open',
      createdAt: Date.now(),
    });
  },
});
export const requests = query({
  args: {},
  handler: async (ctx) => {
    const person = await currentPerson(ctx);
    return (
      await ctx.db
        .query('personalDataRequests')
        .withIndex('owner', (q) => q.eq('ownerId', person._id))
        .order('desc')
        .take(30)
    ).map((row) => ({
      id: row._id,
      kind: row.kind,
      state: row.state,
      createdAt: row.createdAt,
      message: row.message,
      response: row.response ?? null,
    }));
  },
});
export const pendingRequests = internalQuery({
  args: {},
  handler: (ctx) =>
    ctx.db
      .query('personalDataRequests')
      .withIndex('state', (q) => q.eq('state', 'open'))
      .order('asc')
      .take(100),
});
export const resolveRequest = internalMutation({
  args: { id: v.id('personalDataRequests'), response: v.string() },
  handler: async (ctx, { id, response }) => {
    if (!response.trim() || response.length > 2000)
      throw Error('Use a response of 1–2000 characters.');
    const row = await ctx.db.get(id);
    if (!row) throw Error('Data request unavailable.');
    if (row.state === 'resolved') return;
    await ctx.db.patch(id, {
      state: 'resolved',
      response: response.trim(),
      resolvedAt: Date.now(),
    });
  },
});
