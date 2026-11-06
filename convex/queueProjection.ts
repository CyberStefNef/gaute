import { hasGpsRouteEndpoint } from '../src/lib/route-privacy';
import { offerTermsText } from '../src/lib/offer-terms';
import { publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import { groupPrivacyPolicy } from './groupPrivacyPolicy';
import { visibleSharedText } from '../src/lib/content-safety';
import { type InternalState, memberForHash } from './queueState';
export function project(
  state: InternalState,
  memberHash: string,
  access: 'view' | 'edit' = 'edit',
  privacy?: Awaited<ReturnType<typeof groupPrivacyPolicy>>,
) {
  const me = memberForHash(state, memberHash);
  const blocked = new Set([
    ...(me?.blockedMemberIds || []),
    ...state.metadata.members.filter((m) => m.suspended).map((m) => m.id),
  ]);
  const visibleMember = (id: string | undefined) =>
    !id || (!blocked.has(id) && (privacy?.identityVisible(id) ?? true));
  const visibleField = (id: string | undefined, cell: string) =>
    visibleMember(id) && (privacy?.field(id, cell) ?? true);
  // A block removes that member from the order; a privacy limit hides the whole round.
  const paymentLimited =
    state.metadata.paymentRounds?.order.some(
      (id) => visibleMember(id) && !visibleField(id, 'payment'),
    ) ?? false;
  const payments = state.metadata.paymentRounds;
  const paymentOrder = payments?.order.filter(visibleMember) || [];
  return {
    access,
    ...(me ? { memberId: me.id } : {}),
    revision: state.group.revision,
    items: state.items
      .filter((x) => visibleMember(x.createdByMemberId))
      .map((x) => ({
        ...publicPlannedBeer(x),
        createdByMemberId: visibleField(x.createdByMemberId, 'item:' + x.id + ':create')
          ? x.createdByMemberId
          : undefined,
        noteByMemberId: visibleField(x.noteByMemberId, 'item:' + x.id + ':note')
          ? x.noteByMemberId
          : undefined,
        venue: visibleSharedText(x.venue),
        beer: visibleSharedText(x.beer),
        note: visibleField(x.noteByMemberId, 'item:' + x.id + ':note')
          ? visibleSharedText(x.note, '')
          : '',
        beerCounts: Object.fromEntries(
          Object.entries(x.beerCounts || {})
            .filter(([id]) => visibleMember(id))
            .map(([id, value]) => [id, privacy?.count(id, x.id, value) ?? value])
            .filter(
              ([id, value]) =>
                Boolean(value) ||
                ((x.beerCounts?.[String(id)] ?? 0) === 0 && (privacy?.allowed(String(id)) ?? true)),
            ),
        ),
        displayCondition: offerTermsText(x.condition),
      })),
    metadata: {
      name:
        privacy?.global('group:name') === false ||
        (state.metadata.nameMemberId && !visibleMember(state.metadata.nameMemberId))
          ? undefined
          : state.metadata.name,
      saved: state.metadata.saved ?? false,
      eveningRevision: state.metadata.eveningRevision ?? 1,
      eveningClosedAt: state.metadata.eveningClosedAt,
      participationRevision: me?.participationRevision ?? 1,
      leftTonight: me?.leftTonight ?? false,
      journeyVersion: state.metadata.journeyVersion,
      planProgressVersion: state.metadata.planProgressVersion,
      travel: privacy?.global('group:travel') === false ? undefined : state.metadata.travel,
      notificationGroupId: state.group.key,
      notifications:
        access === 'edit' && me
          ? (state.metadata.notifications || [])
              .filter(
                (n) =>
                  n.recipientIds.includes(me.id) &&
                  visibleField(n.memberId, 'notification:' + n.id),
              )
              .map(({ recipientIds: _, ...event }) => ({
                ...event,
                memberName: visibleSharedText(event.memberName),
                venueName: visibleSharedText(event.venueName),
              }))
          : [],
      notificationsReadRevision: me?.notificationsReadRevision || 0,
      ...(me?.pushConsent ? { myPushConsent: me.pushConsent } : {}),
      paymentRounds:
        payments && paymentOrder.length && !paymentLimited
          ? {
              ...payments,
              order: paymentOrder,
              nextIndex: paymentOrder.indexOf(payments.order[payments.nextIndex]),
              counts: Object.fromEntries(
                Object.entries(payments.counts).filter(([id]) => visibleMember(id)),
              ),
              lastPayment:
                payments.lastPayment && visibleMember(payments.lastPayment.memberId)
                  ? payments.lastPayment
                  : undefined,
            }
          : undefined,
      ...(privacy?.links.size
        ? {
            privacyLimited: true,
            paymentsHidden: paymentLimited,
            ownPaymentsHidden:
              !!me &&
              !!payments?.order.includes(me.id) &&
              !privacy.sharedWithOthers(me.id, 'payment'),
          }
        : {}),
      blockedMemberIds: me?.blockedMemberIds || [],
      members: state.metadata.members
        .filter((m) => visibleMember(m.id))
        .map(
          ({
            id,
            name,
            presenceVersion,
            checkedInVenueId,
            checkedInVenueName,
            checkedInAt,
            travel,
            leftTonight,
          }) => ({
            leftTonight: id === me?.id || privacy?.allowed(id) !== false ? leftTonight : undefined,
            id,
            presenceVersion,
            name: visibleSharedText(name),
            checkedInVenueId: visibleField(id, 'member:presence') ? checkedInVenueId : undefined,
            checkedInVenueName: visibleField(id, 'member:presence')
              ? checkedInVenueName
              : undefined,
            checkedInAt: visibleField(id, 'member:presence') ? checkedInAt : undefined,
            travel: visibleField(id, 'member:travel') ? travel : undefined,
          }),
        ),
      adminMemberId: state.metadata.adminMemberId,
      currentVenueId:
        privacy?.global('group:venue') === false ? undefined : state.metadata.currentVenueId,
      currentVenueName:
        state.metadata.currentVenueId && privacy?.global('group:venue') !== false
          ? visibleSharedText(
              state.metadata.currentVenueName ||
                state.items.find((x) => !x.deleted && x.venueId === state.metadata.currentVenueId)
                  ?.venue ||
                '',
            )
          : undefined,
      currentRoundId: state.metadata.currentRoundId,
      rounds: state.metadata.rounds.map((round) => ({
        id: round.id,
        venueId: round.venueId,
        venueName: visibleSharedText(round.venueName),
        status: round.status,
        eligibleMemberIds: round.eligibleMemberIds.filter((id) =>
          visibleField(id, 'score:' + round.id),
        ),
        submittedMemberIds: Object.keys(round.scores).filter((id) =>
          visibleField(id, 'score:' + round.id),
        ),
        ...(me ? { myScoreVersion: round.scoreVersions?.[me.id] ?? 0 } : {}),
        ...(me && round.scores[me.id] !== undefined ? { myScore: round.scores[me.id] } : {}),
        ...(round.status === 'revealed'
          ? {
              ratings: Object.entries(round.scores)
                .filter(([id]) => visibleField(id, 'score:' + round.id))
                .map(([memberId, score]) => ({
                  memberId,
                  score,
                })),
            }
          : {}),
      })),
      // Legacy GPS routes must not be returned to members or view-only links.
      routes: state.metadata.routes
        .filter(
          (route) =>
            !hasGpsRouteEndpoint(route.plan) &&
            visibleField(route.createdByMemberId, 'route:' + route.id),
        )
        .map((route) => ({
          ...route,
          name: visibleSharedText(route.name),
          plan: publicSavedPlan(route.plan),
        })),
    },
  };
}
