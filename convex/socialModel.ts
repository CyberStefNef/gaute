import { venueById } from './venueIdentity';
import { appendPrivacyLedger } from './privacyLedger';
import { canReadSocialInbox } from './socialInboxPolicy';
import { insertSocialInbox } from './socialNotificationModel';
import { collectCommunityVisit, invalidateCommunity } from './communityModel';
import { sharingEnabled, assertPersonMayShare } from './sharingPolicy';
import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { blocked, friendship, hiddenAt, maySeeVisit, socialPair } from './socialPolicy';
import { resolveSocialNight } from '../src/lib/social-night';
import { SharedQueue } from './model';
import { advanceLiveStatus } from './personLiveStatus';
import { refreshAchievements } from './achievementModel';
import { removeCheersBetween } from './eveningModel';

type Ctx = QueryCtx | MutationCtx;
export type CheckInInput = {
  operationId: string;
  venueId: string;
  occurredAt: number;
  timeZone: string;
  audience: 'private' | 'friends' | 'group';
  groupLinkId?: Id<'personGroupLinks'>;
  groupAudience?: string[];
  groupEveningRevision?: number;
  groupParticipationRevision?: number;
  privacyRevision: number;
  /** Private history only: never advances live status or presence. */
  historyOnly?: boolean;
};
async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
function limit(value: string, max: number) {
  if (!value || value.length > max) throw new ConvexError('Invalid social request.');
}

// Construct only after currentPerson has verified a live authenticated session.
export class SocialModel {
  constructor(
    private ctx: Ctx,
    private person: Doc<'people'>,
  ) {}
  private get writer() {
    return this.ctx as MutationCtx;
  }
  private policy() {
    return this.ctx.db
      .query('socialPolicies')
      .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
      .unique();
  }
  private async requireOther(otherId: Id<'people'>) {
    if (otherId === this.person._id) throw new ConvexError('Choose another person.');
    const other = await this.ctx.db.get(otherId);
    if (
      !other ||
      other.deletedAt !== undefined ||
      other.mergingAt !== undefined ||
      other.suspendedAt !== undefined ||
      (await blocked(this.ctx, this.person._id, otherId))
    )
      throw new ConvexError('This person is unavailable.');
    return other;
  }
  async ghostStatus() {
    const policy = await this.policy();
    const active =
      policy?.ghost !== undefined &&
      policy.ghost !== 'off' &&
      (policy.ghostUntil === undefined || policy.ghostUntil > Date.now());
    return {
      mode: active ? policy!.ghost : ('off' as const),
      until: active ? (policy!.ghostUntil ?? null) : null,
      privacyRevision: this.person.privacyRevision,
      timeZone: policy?.night && policy.night.expiresAt > Date.now() ? policy.night.timeZone : null,
    };
  }
  async setGhost(
    mode: 'off' | 'tonight' | 'indefinite',
    timeZone: string,
    expectedRevision: number,
  ) {
    if (expectedRevision !== this.person.privacyRevision)
      throw new ConvexError('Privacy changed. Refresh before changing Ghost mode.');
    if (mode !== 'off') return this.applyRestriction(mode, Date.now(), timeZone);
    const now = Date.now(),
      previous = await this.policy();
    if (previous?.activePeriodId) {
      const period = await this.ctx.db.get(previous.activePeriodId);
      if (period && period.endsAt > now) await this.writer.db.patch(period._id, { endsAt: now });
    }
    if (previous)
      await this.writer.db.patch(previous._id, {
        ghost: 'off',
        ghostUntil: undefined,
        activePeriodId: undefined,
        groupHiddenPeriods: previous.groupHiddenPeriods?.map((range) =>
          range.startsAt <= now && range.endsAt > now ? { ...range, endsAt: now } : range,
        ),
      });
    await this.writer.db.patch(this.person._id, {
      privacyRevision: this.person.privacyRevision + 1,
      updatedAt: now,
    });
    return {
      mode,
      until: null,
      privacyRevision: this.person.privacyRevision + 1,
      timeZone: previous?.night && previous.night.expiresAt > now ? previous.night.timeZone : null,
    };
  }
  async restrictGhost(input: {
    operationId: string;
    mode: 'tonight' | 'indefinite';
    occurredAt: number;
    timeZone: string;
  }) {
    limit(input.operationId, 120);
    const inputHash = await hash(JSON.stringify([input.mode, input.occurredAt, input.timeZone]));
    const previous = await this.ctx.db
      .query('privacyOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', input.operationId),
      )
      .unique();
    if (previous) {
      if (previous.inputHash !== inputHash) throw new ConvexError('Operation ID was already used.');
      return this.ghostStatus();
    }
    if (
      !Number.isSafeInteger(input.occurredAt) ||
      input.occurredAt > Date.now() + 120_000 ||
      input.occurredAt < 0
    )
      throw new ConvexError('Privacy time is outside the supported range.');
    const result = await this.applyRestriction(
      input.mode,
      Math.min(input.occurredAt, Date.now()),
      input.timeZone,
    );
    await this.writer.db.insert('privacyOperations', {
      ownerId: this.person._id,
      operationId: input.operationId,
      inputHash,
      createdAt: Date.now(),
    });
    return result;
  }
  private async applyRestriction(
    mode: 'tonight' | 'indefinite',
    occurredAt: number,
    timeZone: string,
  ) {
    await appendPrivacyLedger(this.writer, {
      kind: 'ghost',
      ownerId: this.person._id,
      mode,
      eventAt: occurredAt,
      timeZone,
    });
    await invalidateCommunity(this.writer);
    const now = Date.now(),
      previous = await this.policy();
    const night = resolveSocialNight(occurredAt, timeZone, previous?.night);
    const currentIndefinite = previous?.ghost === 'indefinite';
    const currentTonight = previous?.ghost === 'tonight' && (previous.ghostUntil ?? 0) > now;
    let startsAt = night.startsAt;
    let endsAt = mode === 'indefinite' ? Number.MAX_SAFE_INTEGER : night.expiresAt;
    const overlaps = await this.ctx.db
      .query('hiddenPeriods')
      .withIndex('ownerEnd', (q) => q.eq('ownerId', this.person._id).gte('endsAt', startsAt))
      .take(65);
    if (overlaps.length > 64) throw new ConvexError('Privacy history requires reconciliation.');
    let mergedActive = false;
    for (const period of overlaps) {
      if (period.startsAt <= endsAt) {
        startsAt = Math.min(startsAt, period.startsAt);
        endsAt = Math.max(endsAt, period.endsAt);
        mergedActive ||= period._id === previous?.activePeriodId;
        await this.writer.db.delete(period._id);
      }
    }
    const periodId = await this.writer.db.insert('hiddenPeriods', {
      ownerId: this.person._id,
      startsAt,
      endsAt,
    });
    const priorRanges =
      previous?.groupHiddenPeriods ??
      (
        await this.ctx.db
          .query('hiddenPeriods')
          .withIndex('ownerStart', (q) => q.eq('ownerId', this.person._id))
          .take(5001)
      ).map((range) => ({ startsAt: range.startsAt, endsAt: range.endsAt }));
    const groupHiddenPeriods: { startsAt: number; endsAt: number }[] = [];
    for (const range of [...priorRanges, { startsAt, endsAt }].sort(
      (a, b) => a.startsAt - b.startsAt,
    )) {
      const last = groupHiddenPeriods.at(-1);
      if (last && range.startsAt <= last.endsAt) last.endsAt = Math.max(last.endsAt, range.endsAt);
      else groupHiddenPeriods.push({ ...range });
    }
    if (groupHiddenPeriods.length > 5000)
      throw new ConvexError('Privacy history requires reconciliation.');
    const lastRestrictionRevision = this.person.privacyRevision + 1;
    const active = mode === 'indefinite' || night.expiresAt > now;
    // A late restriction hides its original night. It never replaces a newer
    // live night or shortens an existing indefinite restriction.
    if (active || mergedActive) {
      const ghost = currentIndefinite || mode === 'indefinite' ? 'indefinite' : 'tonight';
      const liveNight =
        (currentIndefinite || currentTonight) && previous?.night ? previous.night : night;
      const value = {
        ownerId: this.person._id,
        ghost,
        night: liveNight,
        ghostUntil:
          ghost === 'tonight' ? Math.max(previous?.ghostUntil ?? 0, night.expiresAt) : undefined,
        activePeriodId: periodId,
        groupHiddenPeriods,
        lastRestrictionRevision,
      } as const;
      if (previous) await this.writer.db.replace(previous._id, value);
      else await this.writer.db.insert('socialPolicies', value);
    }
    if (!active && !mergedActive) {
      if (previous)
        await this.writer.db.patch(previous._id, { groupHiddenPeriods, lastRestrictionRevision });
      else
        await this.writer.db.insert('socialPolicies', {
          ownerId: this.person._id,
          ghost: 'off',
          groupHiddenPeriods,
          lastRestrictionRevision,
        });
    }
    const intent = await this.ownIntent();
    if (intent && intent.occurredAt >= startsAt && intent.occurredAt < endsAt)
      await this.writer.db.delete(intent._id);
    const presence = await this.ctx.db
      .query('socialPresence')
      .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
      .unique();
    if (presence && presence.occurredAt >= startsAt && presence.occurredAt < endsAt)
      await this.writer.db.delete(presence._id);
    await this.writer.db.patch(this.person._id, {
      privacyRevision: this.person.privacyRevision + 1,
      updatedAt: now,
    });
    const policy = await this.policy();
    return {
      mode:
        policy &&
        policy.ghost !== 'off' &&
        (policy.ghostUntil === undefined || policy.ghostUntil > now)
          ? policy.ghost
          : ('off' as const),
      until:
        policy?.ghost === 'tonight' && (policy.ghostUntil ?? 0) > now ? policy.ghostUntil! : null,
      privacyRevision: this.person.privacyRevision + 1,
      timeZone: policy?.night && policy.night.expiresAt > now ? policy.night.timeZone : null,
    };
  }
  async setIntent(input: {
    operationId: string;
    kind: 'available' | 'heading';
    occurredAt: number;
    timeZone: string;
    privacyRevision: number;
    ghostExceptionConfirmed: boolean;
    venueId?: string;
    eta?: number;
  }) {
    if (!this.person.displayName)
      throw new ConvexError('Choose a display name before sharing status.');
    limit(input.operationId, 80);
    const inputHash = await hash(
      JSON.stringify([
        input.kind,
        input.occurredAt,
        input.timeZone,
        input.privacyRevision,
        input.ghostExceptionConfirmed,
        input.venueId ?? null,
        input.eta ?? null,
      ]),
    );
    const applied = await this.ctx.db
      .query('intentOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', input.operationId),
      )
      .unique();
    if (applied) {
      if (applied.inputHash && applied.inputHash !== inputHash)
        throw new ConvexError('Operation ID was already used.');
      return;
    }
    assertPersonMayShare(this.person);
    const now = Date.now();
    if (
      !Number.isSafeInteger(input.occurredAt) ||
      input.occurredAt > now + 120_000 ||
      input.occurredAt < now - 31 * 86_400_000
    )
      throw new ConvexError('Status time is outside the supported range.');
    if (input.privacyRevision !== this.person.privacyRevision)
      throw new ConvexError('Privacy changed. Review this sharing action.');
    const ghosted = (await this.ghostStatus()).mode !== 'off';
    if (ghosted && !input.ghostExceptionConfirmed)
      throw new ConvexError('Confirm this status and its audience while Ghost mode is on.');
    if ((await hiddenAt(this.ctx, this.person._id, input.occurredAt)) && !ghosted)
      throw new ConvexError('That evening stays hidden. Choose a new deliberate action.');
    const recent = await this.ctx.db
      .query('intentOperations')
      .withIndex('ownerCreated', (q) =>
        q.eq('ownerId', this.person._id).gte('createdAt', now - 3_600_000),
      )
      .take(31);
    if (recent.length >= 30) throw new ConvexError('Status limit reached. Try again later.');
    const occurredAt = Math.min(now, input.occurredAt),
      policy = await this.policy();
    // A delayed action keeps its original 06:00 expiry even if a newer live
    // policy in another timezone overlaps that old occurrence.
    const originalNight = resolveSocialNight(occurredAt, input.timeZone);
    const night =
      originalNight.expiresAt <= now
        ? originalNight
        : resolveSocialNight(occurredAt, input.timeZone, policy?.night);
    let venue: Doc<'venues'> | null = null;
    if (input.kind === 'heading') {
      if (!input.venueId) throw new ConvexError('Choose a destination.');
      venue = await venueById(this.ctx, input.venueId!);
      if (!venue) throw new ConvexError('This venue is unavailable.');
    } else if (input.venueId || input.eta !== undefined)
      throw new ConvexError('Availability has no destination.');
    if (
      input.eta !== undefined &&
      (!Number.isSafeInteger(input.eta) || input.eta < occurredAt || input.eta >= night.expiresAt)
    )
      throw new ConvexError('Choose an arrival time before the night ends.');
    await this.writer.db.insert('intentOperations', {
      ownerId: this.person._id,
      operationId: input.operationId,
      inputHash,
      createdAt: now,
    });
    // A delayed status is never presented as a fresh destination/availability.
    if (night.expiresAt <= now || occurredAt < now - 300_000) return;
    const previous = await this.ownIntent();
    if (previous && previous.occurredAt > occurredAt) return;
    if (input.kind === 'heading' && occurredAt < (this.person.liveStatusAt ?? 0)) return;
    if (previous) await this.writer.db.delete(previous._id);
    const shareRevision = this.person.shareRevision + 1;
    await this.writer.db.patch(this.person._id, { shareRevision });
    await this.writer.db.insert('socialIntents', {
      ownerId: this.person._id,
      operationId: input.operationId,
      kind: input.kind,
      occurredAt,
      expiresAt: night.expiresAt,
      night,
      shareRevision,
      privacyRevision: this.person.privacyRevision,
      exception: ghosted && input.ghostExceptionConfirmed,
      ...(venue ? { venueId: venue.key, venueName: venue.name } : {}),
      ...(input.eta !== undefined ? { eta: input.eta } : {}),
    });
    if (policy) await this.writer.db.patch(policy._id, { night });
    else
      await this.writer.db.insert('socialPolicies', {
        ownerId: this.person._id,
        ghost: 'off',
        night,
      });
    if (input.kind === 'heading') {
      const updated = await advanceLiveStatus(this.writer, this.person, occurredAt);
      if (updated) this.person = updated;
    }
  }
  async ownIntent() {
    return this.ctx.db
      .query('socialIntents')
      .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
      .unique();
  }
  async stopIntent() {
    const status = await this.ownIntent();
    if (status) await this.writer.db.delete(status._id);
  }
  async finishIntent(operationId: string) {
    limit(operationId, 80);
    const operation = await this.ctx.db
      .query('intentOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', operationId),
      )
      .unique();
    if (!operation)
      await this.writer.db.insert('intentOperations', {
        ownerId: this.person._id,
        operationId,
        stoppedAt: Date.now(),
        createdAt: Date.now(),
      });
    else if (operation.stoppedAt === undefined)
      await this.writer.db.patch(operation._id, { stoppedAt: Date.now() });
    const current = await this.ownIntent();
    if (current?.operationId === operationId) await this.writer.db.delete(current._id);
  }
  async friendIntents() {
    if (!sharingEnabled()) return [];
    const result = [];
    for (const friend of await this.friends()) {
      if (friend.muted) continue;
      const status = await new SocialModel(
        this.ctx,
        (await this.ctx.db.get(friend.id))!,
      ).ownIntent();
      if (!status || status.expiresAt <= Date.now()) continue;
      const relation = (await friendship(this.ctx, this.person._id, friend.id))!;
      if (
        status.shareRevision <=
        (relation.left === friend.id ? relation.leftCutoff : relation.rightCutoff)
      )
        continue;
      const person = (await this.ctx.db.get(friend.id))!;
      if (status.shareRevision <= (person.publicCutoff ?? 0)) continue;
      const exception = status.exception && status.privacyRevision === person.privacyRevision;
      if ((await hiddenAt(this.ctx, friend.id, status.occurredAt)) && !exception) continue;
      result.push({
        personId: friend.id,
        displayName: friend.displayName,
        kind: status.kind,
        activityGroupKey: `night:${friend.id}:${status.night.startsAt}:${status.night.expiresAt}`,
        occurredAt: status.occurredAt,
        expiresAt: status.expiresAt,
        venueId: status.venueId ?? null,
        venueName: status.venueName ?? null,
        eta: status.eta ?? null,
      });
    }
    return result.sort((a, b) => b.occurredAt - a.occurredAt);
  }
  async createFriendInvite() {
    assertPersonMayShare(this.person);
    if (!this.person.displayName)
      throw new ConvexError('Choose a display name before inviting friends.');
    const recent = await this.ctx.db
      .query('friendInvites')
      .withIndex('owner', (q) =>
        q.eq('ownerId', this.person._id).gte('createdAt', Date.now() - 86_400_000),
      )
      .take(21);
    if (recent.length >= 20) throw new ConvexError('Invite limit reached. Try again tomorrow.');
    const token = crypto.randomUUID() + crypto.randomUUID(),
      now = Date.now(),
      expiresAt = now + 7 * 86_400_000;
    const inviteId = await this.writer.db.insert('friendInvites', {
      ownerId: this.person._id,
      tokenHash: await hash(token),
      expiresAt,
      createdAt: now,
    });
    return { inviteId, token, expiresAt };
  }
  async revokeFriendInvite(inviteId: Id<'friendInvites'>) {
    const invite = await this.ctx.db.get(inviteId);
    if (!invite || invite.ownerId !== this.person._id) throw new ConvexError('Invite unavailable.');
    await this.writer.db.patch(inviteId, { revokedAt: Date.now() });
  }
  async acceptFriendInvite(inviteId: Id<'friendInvites'>, token: string) {
    assertPersonMayShare(this.person);
    limit(token, 150);
    const invite = await this.ctx.db.get(inviteId);
    if (
      !invite ||
      invite.revokedAt !== undefined ||
      invite.expiresAt <= Date.now() ||
      invite.tokenHash !== (await hash(token))
    )
      throw new ConvexError('Invite unavailable.');
    if (!this.person.displayName) throw new ConvexError('Choose a display name before accepting.');
    await this.requireOther(invite.ownerId);
    const relation = await friendship(this.ctx, this.person._id, invite.ownerId),
      now = Date.now();
    if (relation?.state !== 'accepted') {
      if (
        (await this.friends()).length >= 200 ||
        (await new SocialModel(this.ctx, (await this.ctx.db.get(invite.ownerId))!).friends())
          .length >= 200
      )
        throw new ConvexError('Friend limit reached.');
      const [left, right] = [this.person._id, invite.ownerId].sort();
      const leftCutoff = (await this.ctx.db.get(left))!.shareRevision;
      const rightCutoff = (await this.ctx.db.get(right))!.shareRevision;
      if (relation)
        await this.writer.db.patch(relation._id, {
          state: 'accepted',
          acceptedAt: now,
          updatedAt: now,
          leftCutoff,
          rightCutoff,
        });
      else
        await this.writer.db.insert('friendships', {
          pair: socialPair(left, right),
          left,
          right,
          leftCutoff,
          rightCutoff,
          state: 'accepted',
          acceptedAt: now,
          updatedAt: now,
        });
      await this.writer.db.patch(inviteId, {
        acceptedCount: (invite.acceptedCount ?? (invite.claimedBy ? 1 : 0)) + 1,
      });
      await insertSocialInbox(this.writer, {
        recipientId: invite.ownerId,
        actorId: this.person._id,
        sourceKey: `friend:${inviteId}:${this.person._id}`,
        kind: 'friend-accepted',
        createdAt: now,
      });
    }
    return invite.ownerId;
  }
  async friends() {
    const [left, right] = await Promise.all([
      this.ctx.db
        .query('friendships')
        .withIndex('left', (q) => q.eq('left', this.person._id).eq('state', 'accepted'))
        .take(201),
      this.ctx.db
        .query('friendships')
        .withIndex('right', (q) => q.eq('right', this.person._id).eq('state', 'accepted'))
        .take(201),
    ]);
    if (left.length + right.length > 200)
      throw new ConvexError('Friend list requires reconciliation.');
    const result = [];
    for (const relation of [...left, ...right]) {
      const id = relation.left === this.person._id ? relation.right : relation.left;
      const person = await this.ctx.db.get(id);
      if (
        !person ||
        person.deletedAt !== undefined ||
        person.mergingAt !== undefined ||
        person.suspendedAt !== undefined ||
        (await blocked(this.ctx, this.person._id, id))
      )
        continue;
      const mute = await this.ctx.db
        .query('personMutes')
        .withIndex('pair', (q) => q.eq('ownerId', this.person._id).eq('otherId', id))
        .unique();
      result.push({
        id,
        displayName: person.displayName,
        acceptedAt: relation.acceptedAt,
        muted: Boolean(mute),
      });
    }
    return result;
  }
  async removeFriend(otherId: Id<'people'>) {
    await appendPrivacyLedger(this.writer, {
      kind: 'friend-remove',
      ownerId: this.person._id,
      otherId,
    });
    const relation = await friendship(this.ctx, this.person._id, otherId);
    if (relation)
      await this.writer.db.patch(relation._id, { state: 'removed', updatedAt: Date.now() });
    await removeCheersBetween(this.writer, this.person._id, otherId);
  }
  async setBlock(otherId: Id<'people'>, value: boolean, label?: string) {
    if (label !== undefined && (label.length > 40 || /[\u0000-\u001f\u007f]/.test(label)))
      throw new ConvexError('Invalid block label.');
    if (otherId === this.person._id) throw new ConvexError('Choose another person.');
    const existing = await this.ctx.db
      .query('personBlocks')
      .withIndex('pair', (q) => q.eq('ownerId', this.person._id).eq('otherId', otherId))
      .unique();
    if (value) {
      await appendPrivacyLedger(this.writer, { kind: 'block', ownerId: this.person._id, otherId });
      if (!existing)
        await this.writer.db.insert('personBlocks', {
          ownerId: this.person._id,
          otherId,
          ...(label ? { label: label.normalize('NFC').trim() } : {}),
          createdAt: Date.now(),
        });
      const other = await this.ctx.db.get(otherId);
      if (!other || other.deletedAt !== undefined)
        throw new ConvexError('This person is unavailable.');
      for (const [owner, viewerId] of [
        [this.person, otherId],
        [other, this.person._id],
      ] as const) {
        const cutoff = await this.ctx.db
          .query('personDisclosureCutoffs')
          .withIndex('pair', (q) => q.eq('ownerId', owner._id).eq('viewerId', viewerId))
          .unique();
        const value = { ownerId: owner._id, viewerId, shareRevision: owner.shareRevision };
        if (cutoff) await this.writer.db.patch(cutoff._id, value);
        else await this.writer.db.insert('personDisclosureCutoffs', value);
      }
      await this.writer.db.patch(other._id, {
        privacyRevision: other.privacyRevision + 1,
        updatedAt: Date.now(),
      });
      await this.removeFriend(otherId);
    } else if (existing) await this.writer.db.delete(existing._id);
    await this.writer.db.patch(this.person._id, {
      privacyRevision: this.person.privacyRevision + 1,
      updatedAt: Date.now(),
    });
  }
  async setMute(otherId: Id<'people'>, value: boolean) {
    await this.requireOther(otherId);
    if (value)
      await appendPrivacyLedger(this.writer, { kind: 'mute', ownerId: this.person._id, otherId });
    const existing = await this.ctx.db
      .query('personMutes')
      .withIndex('pair', (q) => q.eq('ownerId', this.person._id).eq('otherId', otherId))
      .unique();
    if (value && !existing)
      await this.writer.db.insert('personMutes', { ownerId: this.person._id, otherId });
    else if (!value && existing) await this.writer.db.delete(existing._id);
  }
  async checkIn(input: CheckInInput) {
    for (const version of [input.groupEveningRevision, input.groupParticipationRevision])
      if (version !== undefined && (!Number.isSafeInteger(version) || version < 1))
        throw new ConvexError('Invalid group evening.');

    limit(input.operationId, 80);
    limit(input.venueId, 150);
    limit(input.timeZone, 100);
    const alias = await this.ctx.db
      .query('identityOperationAliases')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', input.operationId),
      )
      .unique();
    const inputHash = await hash(
      JSON.stringify({
        operationId: alias?.originalOperationId ?? input.operationId,
        venueId: input.venueId,
        occurredAt: input.occurredAt,
        timeZone: input.timeZone,
        audience: input.audience,
        privacyRevision: input.privacyRevision,
        ...(input.groupLinkId ? { groupLinkId: input.groupLinkId } : {}),
        ...(input.groupAudience ? { groupAudience: input.groupAudience } : {}),
        ...(input.groupEveningRevision ? { groupEveningRevision: input.groupEveningRevision } : {}),
        ...(input.groupParticipationRevision
          ? { groupParticipationRevision: input.groupParticipationRevision }
          : {}),
        ...(input.historyOnly ? { historyOnly: true } : {}),
      }),
    );
    if (input.historyOnly && input.audience !== 'private')
      throw new ConvexError('Only a private visit can be saved as history.');
    const done = await this.ctx.db
      .query('socialOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', input.operationId),
      )
      .unique();
    if (done) {
      if (done.inputHash && done.inputHash !== inputHash)
        throw new ConvexError('Operation ID was already used.');
      if (done.state === 'deleted') return null;
      if (done.visitId) return done.visitId;
    }
    // A prior withdrawal must also fence an unknown/in-flight creation.
    const audience = done?.state === 'withdrawn' ? 'private' : input.audience;
    if (audience !== 'private') {
      assertPersonMayShare(this.person);
      if (!this.person.displayName) throw new ConvexError('Choose a display name before sharing.');
    }
    const now = Date.now();
    if (
      !Number.isSafeInteger(input.occurredAt) ||
      input.occurredAt > now + 120_000 ||
      input.occurredAt < 0 ||
      (audience !== 'private' && input.occurredAt < now - 31 * 86_400_000)
    )
      throw new ConvexError('Visit time is outside the supported range.');
    if (audience !== 'private' && input.privacyRevision !== this.person.privacyRevision)
      throw new ConvexError('Privacy changed. Review this sharing action.');
    const policy = await this.policy();
    if (
      audience !== 'private' &&
      ((await this.ghostStatus()).mode !== 'off' ||
        (await hiddenAt(this.ctx, this.person._id, input.occurredAt)))
    )
      throw new ConvexError('Save this visit privately while its evening is hidden.');
    const venue = await venueById(this.ctx, input.venueId);
    if (!venue) throw new ConvexError('This venue is unavailable.');
    const occurredAt = Math.min(input.occurredAt, now);
    const currentIntent = await this.ownIntent();
    if (done?.endedAt === undefined && currentIntent && occurredAt >= currentIntent.occurredAt)
      await this.writer.db.delete(currentIntent._id);
    // A delayed action keeps its original 06:00 expiry even if a newer live
    // policy in another timezone overlaps that old occurrence.
    const originalNight = resolveSocialNight(occurredAt, input.timeZone);
    const night =
      originalNight.expiresAt <= now
        ? originalNight
        : resolveSocialNight(occurredAt, input.timeZone, policy?.night);
    const live =
      !input.historyOnly &&
      done?.endedAt === undefined &&
      occurredAt >= now - 300_000 &&
      night.expiresAt > now;
    if (
      audience === 'group' &&
      (!live || !input.groupLinkId || !input.groupAudience || input.groupAudience.length > 50)
    )
      throw new ConvexError('Review this evening check-in or save it privately.');
    if (audience === 'group')
      await new SharedQueue(this.ctx).assertPersonEvening(
        input.groupLinkId!,
        this.person,
        input.groupAudience!,
        input.groupEveningRevision,
        input.groupParticipationRevision,
      );
    let currentLive = false;
    if (live) {
      const updated = await advanceLiveStatus(this.writer, this.person, occurredAt);
      if (updated) {
        this.person = updated;
        currentLive = true;
      }
    }
    const shareRevision = audience !== 'private' ? this.person.shareRevision + 1 : 0;
    if (audience !== 'private') {
      await this.writer.db.patch(this.person._id, { shareRevision });
      this.person = { ...this.person, shareRevision };
    }
    const visitId = await this.writer.db.insert('visits', {
      ownerId: this.person._id,
      operationId: input.operationId,
      inputHash,
      venueId: venue.key,
      venueName: venue.name,
      occurredAt,
      receivedAt: now,
      night,
      audience,
      ...(audience === 'group' ? { groupLinkId: input.groupLinkId } : {}),
      shareRevision,
      ...(done?.endedAt !== undefined ? { endedAt: done.endedAt } : {}),
      ...(audience === 'friends' ? { sharedAt: now } : {}),
    });
    await collectCommunityVisit(this.writer, (await this.ctx.db.get(visitId))!);
    const operation = {
      ownerId: this.person._id,
      operationId: input.operationId,
      inputHash,
      state: done?.state === 'withdrawn' ? ('withdrawn' as const) : ('applied' as const),
      visitId,
      createdAt: done?.createdAt ?? now,
      ...(done?.endedAt !== undefined ? { endedAt: done.endedAt } : {}),
    };
    if (done) await this.writer.db.patch(done._id, operation);
    else await this.writer.db.insert('socialOperations', operation);
    await this.bumpVisitRevision();
    const place = await this.ctx.db
      .query('personalPlaces')
      .withIndex('ownerVenue', (q) => q.eq('ownerId', this.person._id).eq('venueId', venue.key))
      .unique();
    if (place)
      await this.writer.db.patch(place._id, {
        visits: place.visits + 1,
        firstVisitAt: Math.min(place.firstVisitAt, occurredAt),
        lastVisitAt: Math.max(place.lastVisitAt, occurredAt),
        venueName: venue.name,
      });
    else
      await this.writer.db.insert('personalPlaces', {
        ownerId: this.person._id,
        venueId: venue.key,
        venueName: venue.name,
        visits: 1,
        firstVisitAt: occurredAt,
        lastVisitAt: occurredAt,
      });
    await refreshAchievements(this.writer, this.person._id, [night.startsAt]);
    if (audience === 'friends' && currentLive && now - occurredAt <= 5 * 60_000) {
      for (const friend of await this.friends()) {
        if (friend.muted) continue;
        const sourceKey = `check-in:${this.person._id}:${night.date}`;
        const old = await this.ctx.db
          .query('socialInbox')
          .withIndex('source', (q) => q.eq('recipientId', friend.id).eq('sourceKey', sourceKey))
          .unique();
        if (old) await this.writer.db.patch(old._id, { visitId });
        else
          await insertSocialInbox(this.writer, {
            recipientId: friend.id,
            actorId: this.person._id,
            kind: 'check-in',
            sourceKey,
            visitId,
            createdAt: occurredAt,
          });
      }
    }
    // Replay may save history, but cannot turn an old check-in into fresh presence.
    if (currentLive) {
      const presence = await this.ctx.db
        .query('socialPresence')
        .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
        .unique();
      if (!presence || presence.occurredAt <= occurredAt) {
        if (presence) {
          await this.writer.db.patch(presence.visitId, { endedAt: occurredAt });
          await this.writer.db.delete(presence._id);
        }
        if (audience !== 'private')
          await this.writer.db.insert('socialPresence', {
            ownerId: this.person._id,
            visitId,
            occurredAt,
            expiresAt: night.expiresAt,
          });
      }
    }
    // Only live sharing establishes the current night. Historical replay and a
    // private visit cannot change the frozen timezone of a live sharing window.
    if (
      done?.endedAt === undefined &&
      audience !== 'private' &&
      input.occurredAt >= now - 5 * 60_000 &&
      night.expiresAt > now
    ) {
      if (policy) await this.writer.db.patch(policy._id, { night });
      else
        await this.writer.db.insert('socialPolicies', {
          ownerId: this.person._id,
          ghost: 'off',
          night,
        });
    }
    if (audience === 'group' && currentLive)
      await new SharedQueue(this.ctx).publishPersonVisit(
        input.groupLinkId!,
        this.person,
        venue,
        occurredAt,
        night.timeZone,
        input.groupAudience!,
        input.groupEveningRevision,
        input.groupParticipationRevision,
      );
    return visitId;
  }
  private async bumpVisitRevision() {
    const revision = (this.person.visitRevision ?? 0) + 1;
    await this.writer.db.patch(this.person._id, { visitRevision: revision });
    this.person = { ...this.person, visitRevision: revision };
    return revision;
  }
  async restrictVisit(operationId: string, remove: boolean) {
    await appendPrivacyLedger(this.writer, {
      kind: 'visit',
      ownerId: this.person._id,
      operationId,
      remove,
    });
    limit(operationId, 80);
    const operation = await this.ctx.db
      .query('socialOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', operationId),
      )
      .unique();
    if (operation?.state === 'deleted') return { revision: this.person.visitRevision ?? 0 };
    if (operation?.visitId) {
      await this.withdrawVisit(operation.visitId, remove);
    } else {
      const state = remove ? ('deleted' as const) : ('withdrawn' as const);
      if (operation) await this.writer.db.patch(operation._id, { state });
      else
        await this.writer.db.insert('socialOperations', {
          ownerId: this.person._id,
          operationId,
          state,
          createdAt: Date.now(),
        });
      await this.bumpVisitRevision();
    }
    return { revision: this.person.visitRevision ?? 0 };
  }
  async leave() {
    const presence = await this.ctx.db
      .query('socialPresence')
      .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
      .unique();
    if (presence) {
      const updated = await advanceLiveStatus(this.writer, this.person, Date.now());
      if (updated) this.person = updated;
    }
  }
  async finishVisit(operationId: string) {
    limit(operationId, 80);
    const operation = await this.ctx.db
      .query('socialOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', operationId),
      )
      .unique();
    if (operation?.endedAt !== undefined || operation?.state === 'deleted')
      return { revision: this.person.visitRevision ?? 0 };
    const endedAt = Date.now();
    if (!operation) {
      // The arrival may still be in flight. Keep its eventual history private
      // and fence presence before accepting a delayed creation with this ID.
      await this.writer.db.insert('socialOperations', {
        ownerId: this.person._id,
        operationId,
        state: 'withdrawn',
        endedAt,
        createdAt: endedAt,
      });
    } else {
      await this.writer.db.patch(operation._id, { endedAt });
      if (operation.visitId) {
        const visit = await this.ctx.db.get(operation.visitId);
        if (visit) await this.writer.db.patch(visit._id, { endedAt: visit.endedAt ?? endedAt });
        const presence = await this.ctx.db
          .query('socialPresence')
          .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
          .unique();
        if (presence?.visitId === operation.visitId) {
          const updated = await advanceLiveStatus(this.writer, this.person, endedAt);
          if (updated) this.person = updated;
        }
      }
    }
    return { revision: await this.bumpVisitRevision() };
  }
  async correctVisit(input: {
    operationId: string;
    visitId: Id<'visits'>;
    expectedVenueId: string;
    expectedOccurredAt: number;
    venueId: string;
    occurredAt: number;
  }) {
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(input.operationId))
      throw new ConvexError('Choose a new correction operation.');
    const operationId = `correction:${input.operationId}`;
    const inputHash = await hash(JSON.stringify(input));
    const receipt = await this.ctx.db
      .query('socialOperations')
      .withIndex('operation', (q) =>
        q.eq('ownerId', this.person._id).eq('operationId', operationId),
      )
      .unique();
    if (receipt) {
      if (receipt.inputHash !== inputHash) throw new ConvexError('Correction operation changed.');
      return { revision: this.person.visitRevision ?? 0 };
    }
    const visit = await this.ctx.db.get(input.visitId);
    if (!visit || visit.ownerId !== this.person._id) throw new ConvexError('Visit unavailable.');
    if (visit.venueId !== input.expectedVenueId || visit.occurredAt !== input.expectedOccurredAt)
      throw new ConvexError('The visit changed. Review before correcting.');
    if (
      !Number.isSafeInteger(input.occurredAt) ||
      input.occurredAt < 0 ||
      input.occurredAt > Date.now()
    )
      throw new ConvexError('Choose a valid visit time in the past.');
    limit(input.venueId, 150);
    const venue = await venueById(this.ctx, input.venueId);
    if (!venue) throw new ConvexError('This venue is unavailable.');
    // Correction is restrictive: withdraw the old publication atomically before
    // changing the source. Keep the original night, including its Ghost fence.
    // A corrected visit cannot silently enter friends, groups or aggregates.
    await this.withdrawVisit(visit._id, false);
    await this.writer.db.patch(visit._id, {
      venueId: venue.key,
      venueName: venue.name,
      occurredAt: input.occurredAt,
      audience: 'private',
      groupLinkId: undefined,
      sharedAt: undefined,
      shareRevision: 0,
      endedAt: Math.max(input.occurredAt, visit.endedAt ?? Date.now()),
    });
    for (const venueId of new Set([visit.venueId, venue.key])) {
      const place = await this.ctx.db
        .query('personalPlaces')
        .withIndex('ownerVenue', (q) => q.eq('ownerId', this.person._id).eq('venueId', venueId))
        .unique();
      const count =
        (place?.visits ?? 0) +
        (venueId === venue.key ? 1 : 0) -
        (venueId === visit.venueId ? 1 : 0);
      if (count <= 0) {
        if (place) await this.writer.db.delete(place._id);
        continue;
      }
      const remaining = () =>
        this.ctx.db
          .query('visits')
          .withIndex('ownerVenueTime', (q) =>
            q.eq('ownerId', this.person._id).eq('venueId', venueId),
          );
      const first = await remaining().order('asc').first(),
        last = await remaining().order('desc').first();
      if (!first || !last) throw new ConvexError('Visit history requires reconciliation.');
      const data = {
        ownerId: this.person._id,
        venueId,
        venueName: last.venueName,
        visits: count,
        firstVisitAt: first.occurredAt,
        lastVisitAt: last.occurredAt,
      };
      if (place) await this.writer.db.patch(place._id, data);
      else await this.writer.db.insert('personalPlaces', data);
    }
    await refreshAchievements(this.writer, this.person._id, [visit.night.startsAt]);
    await this.writer.db.insert('socialOperations', {
      ownerId: this.person._id,
      operationId,
      inputHash,
      state: 'applied',
      createdAt: Date.now(),
    });
    return { revision: this.person.visitRevision ?? 0 };
  }
  async withdrawVisit(visitId: Id<'visits'>, remove: boolean) {
    const visit = await this.ctx.db.get(visitId);
    if (!visit || visit.ownerId !== this.person._id) throw new ConvexError('Visit unavailable.');
    await appendPrivacyLedger(this.writer, {
      kind: 'visit',
      ownerId: this.person._id,
      operationId: visit.operationId,
      remove,
    });
    await invalidateCommunity(this.writer);
    const presence = await this.ctx.db
      .query('socialPresence')
      .withIndex('owner', (q) => q.eq('ownerId', this.person._id))
      .unique();
    const groupLink = visit.groupLinkId ? await this.ctx.db.get(visit.groupLinkId) : null;
    const groupPresence = (
      groupLink?.publication as
        | { fields?: Record<string, { at?: number; liveStatusRevision?: number }> }
        | undefined
    )?.fields?.['member:presence'];
    if (
      presence?.visitId === visitId ||
      (groupLink?.personId === this.person._id &&
        this.person.liveStatusAt === visit.occurredAt &&
        groupPresence?.liveStatusRevision === this.person.liveStatusRevision)
    ) {
      const updated = await advanceLiveStatus(this.writer, this.person, Date.now());
      if (updated) this.person = updated;
    }
    if (remove) {
      await this.writer.db.delete(visitId);
      const operation = await this.ctx.db
        .query('socialOperations')
        .withIndex('operation', (q) =>
          q.eq('ownerId', this.person._id).eq('operationId', visit.operationId),
        )
        .unique();
      if (operation)
        await this.writer.db.patch(operation._id, { state: 'deleted', visitId: undefined });
      const place = await this.ctx.db
        .query('personalPlaces')
        .withIndex('ownerVenue', (q) =>
          q.eq('ownerId', this.person._id).eq('venueId', visit.venueId),
        )
        .unique();
      if (place?.visits === 1) await this.writer.db.delete(place._id);
      else if (place) {
        const remaining = () =>
          this.ctx.db
            .query('visits')
            .withIndex('ownerVenueTime', (q) =>
              q.eq('ownerId', this.person._id).eq('venueId', visit.venueId),
            );
        const first = await remaining().order('asc').first(),
          last = await remaining().order('desc').first();
        if (!first || !last) throw new ConvexError('Visit history requires reconciliation.');
        await this.writer.db.patch(place._id, {
          visits: place.visits - 1,
          firstVisitAt: first.occurredAt,
          lastVisitAt: last.occurredAt,
        });
      }
      await refreshAchievements(this.writer, this.person._id, [visit.night.startsAt]);
    } else {
      await this.writer.db.patch(visitId, { audience: 'private', withdrawnAt: Date.now() });
      const operation = await this.ctx.db
        .query('socialOperations')
        .withIndex('operation', (q) =>
          q.eq('ownerId', this.person._id).eq('operationId', visit.operationId),
        )
        .unique();
      if (operation) await this.writer.db.patch(operation._id, { state: 'withdrawn' });
    }
    await this.bumpVisitRevision();
  }
  async presence() {
    const result = [];
    for (const friend of await this.friends()) {
      if (friend.muted) continue;
      const active = await this.ctx.db
        .query('socialPresence')
        .withIndex('owner', (q) => q.eq('ownerId', friend.id))
        .unique();
      if (!active || active.expiresAt <= Date.now()) continue;
      const visit = await this.ctx.db.get(active.visitId);
      if (!visit || !(await maySeeVisit(this.ctx, this.person._id, visit))) continue;
      result.push({
        personId: friend.id,
        displayName: friend.displayName,
        venueId: visit.venueId,
        venueName: visit.venueName,
        checkedInAt: visit.occurredAt,
        activityGroupKey: `night:${friend.id}:${visit.night.startsAt}:${visit.night.expiresAt}`,
        expiresAt: active.expiresAt,
      });
    }
    return result;
  }
  async inbox() {
    if (!sharingEnabled()) return [];
    const rows = await this.ctx.db
      .query('socialInbox')
      .withIndex('recipient', (q) => q.eq('recipientId', this.person._id))
      .order('desc')
      .take(100);
    const result = [];
    for (const row of rows) {
      if (!(await canReadSocialInbox(this.ctx, this.person._id, row))) continue;
      // A declined requester learns only that the request was not accepted.
      const anonymous = row.kind === 'join-declined';
      const actor = (await this.ctx.db.get(row.actorId))!;
      const visit = row.visitId ? await this.ctx.db.get(row.visitId) : null;
      result.push({
        actorId: anonymous ? this.person._id : row.actorId,
        activityAt: visit?.occurredAt ?? row.createdAt,
        activityGroupKey: visit
          ? `night:${row.actorId}:${visit.night.startsAt}:${visit.night.expiresAt}`
          : row.eventId
            ? `event:${row.eventId}`
            : row.joinRequestId
              ? `join:${row._id}`
              : `friend:${row.actorId}`,
        venueName: visit?.venueName ?? null,
        id: row._id,
        kind: row.kind,
        displayName: anonymous ? '' : actor.displayName,
        createdAt: row.createdAt,
        read: row.readAt !== undefined,
        eventId: row.eventId ?? null,
        groupInvitation: row.kind === 'group-invite',
        joinRequestId: row.joinRequestId ?? null,
        venueId: row.visitId ? ((await this.ctx.db.get(row.visitId))?.venueId ?? null) : null,
      });
    }
    return result;
  }
  /**
   * Viewing the inbox acknowledges the updates it showed. An update that arrives
   * later stays unread until a view shows it.
   */
  async readInboxItems(ids: Id<'socialInbox'>[]) {
    if (ids.length > 100) throw new ConvexError('Too many updates.');
    const now = Date.now();
    for (const id of new Set(ids)) {
      const row = await this.ctx.db.get(id);
      if (row?.recipientId === this.person._id && row.readAt === undefined)
        await this.writer.db.patch(id, { readAt: now });
    }
  }
  async readInbox(id: Id<'socialInbox'>) {
    const row = await this.ctx.db.get(id);
    if (!row || row.recipientId !== this.person._id) throw new ConvexError('Update unavailable.');
    await this.writer.db.patch(id, { readAt: Date.now() });
  }
}
