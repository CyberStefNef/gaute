import type { RoundPayments } from './round-payments';
import type { PlannedBeer } from './domain';
import type { RoutePlan } from './routes';
export type SharedItem = PlannedBeer & {
  rank: number;
  deleted?: boolean;
  createdByMemberId?: string;
  noteByMemberId?: string;
};
export type QueueOperation = {
  eveningRevision?: number;
  participationRevision?: number;
  occurredAt?: number;
  privacyRevision?: number;
  id: string;
  itemId: string;
  type: 'add' | 'patch' | 'remove' | 'drink';
  memberId?: string;
  delta?: 1 | -1;
  item?: SharedItem;
  patch?: Partial<Pick<SharedItem, 'done' | 'note' | 'rank'>>;
};
export type TravelStatus = {
  venueId: string;
  venueName: string;
  startedAt: string;
  arrivesAt: string;
};
export type GroupMember = {
  leftTonight?: boolean;
  id: string;
  name: string;
  presenceVersion?: number;
  checkedInVenueId?: string;
  checkedInVenueName?: string;
  checkedInAt?: string;
  travel?: TravelStatus;
};
export type GroupRatingRound = {
  id: string;
  venueId: string;
  venueName: string;
  status: 'voting' | 'revealed' | 'closed';
  eligibleMemberIds: string[];
  submittedMemberIds: string[];
  myScore?: number;
  myScoreVersion?: number;
  ratings?: { memberId: string; score: number }[];
};
export type SavedGroupRoute = {
  id: string;
  name: string;
  plan: RoutePlan;
  createdAt: string;
  createdByMemberId?: string;
};
export type ReportTarget = 'member' | 'route' | 'item' | 'group';
export type ReportReason = 'abuse' | 'sexual' | 'hate' | 'spam' | 'other';
export type ContentReport = {
  target: ReportTarget;
  targetId: string;
  reason: ReportReason;
  details?: string;
};
export type GroupNotification = {
  id: string;
  revision: number;
  kind: 'check-in' | 'come-here';
  memberId: string;
  memberName: string;
  venueId: string;
  venueName: string;
  createdAt: string;
};
export type PushConsent = { id: string; revision: number; enabled: boolean };
export type GroupMetadata = {
  name?: string;
  saved?: boolean;
  eveningRevision?: number;
  eveningClosedAt?: number;
  participationRevision?: number;
  leftTonight?: boolean;
  privacyLimited?: boolean;
  paymentsHidden?: boolean;
  ownPaymentsHidden?: boolean;
  myPushConsent?: PushConsent;
  journeyVersion?: number;
  planProgressVersion?: number;
  travel?: TravelStatus;
  notificationGroupId?: string;
  notifications?: GroupNotification[];
  notificationsReadRevision?: number;
  pushEnabled?: boolean;
  paymentRounds?: RoundPayments;
  members: GroupMember[];
  blockedMemberIds?: string[];
  adminMemberId: string;
  currentVenueId?: string;
  currentVenueName?: string;
  currentRoundId?: string;
  rounds: GroupRatingRound[];
  routes: SavedGroupRoute[];
};
export type QueueSnapshot = {
  acceptedOperationIds?: string[];
  memberId?: string;
  access?: 'view' | 'edit';
  revision: number;
  items: SharedItem[];
  metadata?: GroupMetadata;
};
export type OnlineActionIntent = {
  id: string;
  method: 'paymentRounds' | 'ratings' | 'routes' | 'safety' | 'presence' | 'comeHere';
  key: string;
  input: Record<string, unknown>;
};
export type SharedSession = {
  token: string;
  baseUrl: string;
  installationId: string;
  outbox: QueueOperation[];
  snapshot: QueueSnapshot;
  memberToken?: string;
  adminToken?: string;
  memberId?: string;
  memberName?: string;
  pushToken?: string;
  pushTokens?: string[];
  pushConsent?: PushConsent;
  viewToken?: string;
  storageGeneration?: string;
  pendingJoin?: boolean;
  pendingCreate?: boolean;
  rejectedOperationIds?: string[];
  onlineActions?: OnlineActionIntent[];
};
// Local review builds use their own queue service and never create live groups.
if (
  process.env.EXPO_PUBLIC_PREVIEW === '1' &&
  typeof window === 'undefined' &&
  !process.env.EXPO_PUBLIC_CONVEX_URL
)
  throw Error('A native preview requires its isolated backend URL.');
export const SHARED_BASE_URL =
  process.env.EXPO_PUBLIC_PREVIEW === '1'
    ? process.env.EXPO_PUBLIC_CONVEX_URL ||
      (typeof window !== 'undefined' ? window.location.origin : 'https://gaute.beer')
    : 'https://gaute.beer';
export function applyOperations(
  snapshot: QueueSnapshot,
  operations: QueueOperation[],
): QueueSnapshot {
  const items = new Map(snapshot.items.map((x) => [x.id, { ...x }]));
  for (const op of operations) {
    const item = items.get(op.itemId);
    if (op.type === 'add' && op.item && !item) items.set(op.itemId, { ...op.item });
    else if (op.type === 'remove' && item) items.set(op.itemId, { ...item, deleted: true });
    else if (op.type === 'patch' && item && !item.deleted)
      items.set(op.itemId, { ...item, ...op.patch });
    else if (
      op.type === 'drink' &&
      item &&
      !item.deleted &&
      op.memberId &&
      (op.delta === 1 || op.delta === -1)
    ) {
      const current = item.beerCounts?.[op.memberId] || 0;
      items.set(op.itemId, {
        ...item,
        beerCounts: {
          ...item.beerCounts,
          [op.memberId]: Math.max(0, Math.min(999, current + op.delta)),
        },
      });
    }
  }
  return { ...snapshot, items: [...items.values()] };
}
export function visibleItems(snapshot: QueueSnapshot) {
  return snapshot.items
    .filter((x) => !x.deleted)
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
    .map(({ rank: _, deleted: __, ...x }) => x);
}
export const isViewToken = (value: unknown): value is string =>
  typeof value === 'string' && /^view\.[a-f0-9]{64}\.[A-Za-z0-9_-]{43}$/.test(value);
export const isInviteToken = (value: unknown): value is string =>
  typeof value === 'string' && (/^[A-Za-z0-9_-]{43}$/.test(value) || isViewToken(value));
export function inviteUrl(baseUrl: string, token: string) {
  if (!isInviteToken(token)) throw new Error('Invalid group invite.');
  if (baseUrl !== SHARED_BASE_URL) throw new Error('Use a gaute.beer invite link.');
  return baseUrl + '/join#' + (isViewToken(token) ? 'view' : 'session') + '=' + token;
}
export function parseInvite(value: string): { token: string; baseUrl: string } {
  let token = value.trim(),
    baseUrl = SHARED_BASE_URL;
  if (token.includes('://')) {
    const url = new URL(token),
      web =
        url.protocol === 'https:' ||
        (process.env.EXPO_PUBLIC_PREVIEW === '1' &&
          url.protocol === 'http:' &&
          url.origin === SHARED_BASE_URL);
    const native =
      url.protocol === 'gaute:' ||
      (process.env.EXPO_PUBLIC_PREVIEW === '1' && url.protocol === 'gaute-dev:');
    if (!web && !native) throw new Error('Use an HTTPS invite link.');
    if (web) {
      if (url.origin !== SHARED_BASE_URL)
        throw new Error('This invite uses an unsupported queue server.');
      baseUrl = url.origin;
    }
    const fragment = new URLSearchParams(url.hash.slice(1)),
      view = fragment.has('view')
        ? fragment.get('view')
        : url.searchParams.has('view')
          ? url.searchParams.get('view')
          : undefined;
    if (view !== undefined) {
      if (!isViewToken(view)) throw new Error('Paste the complete view link.');
      token = view;
    } else token = fragment.get('session') || url.searchParams.get('session') || '';
  }
  if (!isInviteToken(token)) throw new Error('Paste the complete invite link.');
  return { token, baseUrl };
}
