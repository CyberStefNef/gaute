import type { RoutePlan } from '../src/lib/routes';
import type { Doc, Id } from './_generated/dataModel';
import * as v from 'valibot';
import { QueueError } from './error';
import { parseInput, nameSchema, operationSchema } from './validation';
import {
  type GroupNotification,
  type TravelStatus,
  type QueueOperation,
  type SharedItem,
  type PushConsent,
} from '../src/lib/shared-protocol';
import { type RoundPayments } from '../src/lib/round-payments';
export type QueueHeaders = {
  eveningRevision?: number;
  participationRevision?: number;
  manageEvening?: boolean;
  memberToken?: string;
  adminToken?: string;
  // Internal authority only: public groups.* validators never accept this field.
  socialActor?: {
    personId: Id<'people'>;
    privacyRevision: number;
    exceptionConfirmed: boolean;
    reviewChanges?: boolean;
    timeZone: string;
  };
  viewerPerson?: Id<'people'>;
};
export type Member = {
  leftTonight?: boolean;
  participationRevision?: number;
  id: string;
  name: string;
  tokenHash: string;
  presenceVersion?: number;
  pushConsent?: PushConsent;
  checkedInVenueId?: string;
  checkedInVenueName?: string;
  checkedInAt?: string;
  travel?: TravelStatus;
  notificationsReadRevision?: number;
  lastInviteAt?: number;
  blockedMemberIds?: string[];
  suspended?: boolean;
};
export type RatingRound = {
  id: string;
  venueId: string;
  venueName: string;
  status: 'voting' | 'revealed' | 'closed';
  eligibleMemberIds: string[];
  scores: Record<string, number>;
  scoreVersions?: Record<string, number>;
};
export type SavedRoute = {
  id: string;
  name: string;
  plan: RoutePlan;
  createdAt: string;
  createdByMemberId?: string;
};
export type StoredNotification = GroupNotification & { recipientIds: string[] };
export type Metadata = {
  nameMemberId?: string;
  name?: string;
  saved?: boolean;
  eveningRevision?: number;
  eveningClosedAt?: number;
  eveningNight?: import('../src/lib/social-night').SocialNight;
  lastStartId?: string;
  journeyVersion?: number;
  planProgressVersion?: number;
  travel?: TravelStatus;
  notifications?: StoredNotification[];
  paymentRounds?: RoundPayments;
  members: Member[];
  adminMemberId: string;
  currentVenueId?: string;
  currentVenueName?: string;
  currentRoundId?: string;
  viewTokenHash?: string;
  joinSecret?: string;
  rounds: RatingRound[];
  routes: SavedRoute[];
  deletion?: {
    memberId: string;
    reportCursor: string | null;
    reportsDone: boolean;
    pushDone?: boolean;
    continuation?: string;
  };
};
export const RECORD_TABLES = ['members', 'items', 'rounds', 'routes', 'notifications'] as const;
export type RecordTable = (typeof RECORD_TABLES)[number];
export type RecordRow = Doc<RecordTable>;
export type InternalState = {
  metadata: Metadata;
  items: SharedItem[];
  group: Doc<'groups'>;
  records: Partial<Record<RecordTable, RecordRow[]>>;
};
export const EDIT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const VIEW_TOKEN = /^view\.([a-f0-9]{64})\.[A-Za-z0-9_-]{43}$/;
export function assertEditable(token: string) {
  if (VIEW_TOKEN.test(token)) throw new QueueError(403, 'This invite is view-only');
}
export const encodeToken = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
export const randomToken = () => encodeToken(crypto.getRandomValues(new Uint8Array(32)));
export const joinSigningKey = (secret: string) =>
  crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
export async function validJoinToken(token: string, groupKey: string, secret?: string) {
  if (!secret) return false;
  const match = /^join\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const signature = Uint8Array.from(
    atob(match[2].replace(/-/g, '+').replace(/_/g, '/') + '='),
    (character) => character.charCodeAt(0),
  );
  if (encodeToken(signature) !== match[2]) return false;
  return crypto.subtle.verify(
    'HMAC',
    await joinSigningKey(secret),
    signature,
    new TextEncoder().encode(groupKey + '.' + match[1]),
  );
}
export async function digest(token?: string) {
  if (!token) return '';
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export function cleanName(value: unknown, fallback?: string) {
  return value === undefined && fallback ? fallback : parseInput(nameSchema, value);
}
export const validOperation = (value: unknown): value is QueueOperation =>
  v.is(operationSchema, value);
export function memberForHash(state: InternalState, hash: string) {
  return state.metadata.members.find((member) => member.tokenHash === hash);
}
export function requireMember(state: InternalState, memberHash: string) {
  const member = memberForHash(state, memberHash);
  if (!member || member.suspended)
    throw new QueueError(403, 'This group membership is unavailable.');
  return member;
}
export function requireAdmin(state: InternalState, adminHash: string, memberHash = '') {
  if (
    (!adminHash || adminHash !== state.group.adminHash) &&
    memberForHash(state, memberHash)?.id !== state.metadata.adminMemberId
  )
    throw new QueueError(403, 'Only the queue creator can do this');
}
export function clean<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
