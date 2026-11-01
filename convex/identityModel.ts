import { appendPrivacyLedger } from './privacyLedger';
import { ConvexError } from 'convex/values';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { authComponent, assertSocialEnabled } from './auth';
import { components } from './_generated/api';
import {
  findPerson,
  grantPersonAccess,
  maySelectPerson,
  personForSession,
  selectPerson,
} from './personIdentity';
import { SharedQueue } from './model';
import { sealPrivate, openPrivate } from './privateEnvelope';

export const identityToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
export async function identityDigest(text: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('');
}
export async function identityActor(ctx: QueryCtx | MutationCtx) {
  assertSocialEnabled();
  const user = await authComponent.getAuthUser(ctx),
    identity = await ctx.auth.getUserIdentity();
  if (typeof identity?.sessionId !== 'string')
    throw new ConvexError('A live device session is required.');
  return { userId: user._id, sessionId: identity.sessionId };
}
type Actor = { userId: string; sessionId: string };
type VaultCredentials = {
  token: string;
  memberToken: string;
  adminToken?: string;
  memberId: string;
  groupKey: string;
  memberName: string;
};
const vaultBinding = (personId: string, linkId: string) => `gaute-group-v1:${personId}:${linkId}`;
export class IdentityModel {
  constructor(
    private ctx: MutationCtx,
    private actor: Actor,
    private sessions?: {
      active: (userId: string, sessionId: string) => Promise<boolean>;
      revoke: (sessionId: string) => Promise<void>;
    },
  ) {}
  private async owner() {
    const person = await findPerson(this.ctx, this.actor.userId, this.actor.sessionId);
    if (!person || person.mergingAt !== undefined || person.mergedInto)
      throw new ConvexError('Your existing available identity is required.');
    return person;
  }
  async saveGroups(proofs: { token: string; memberToken: string; adminToken?: string }[]) {
    if (proofs.length > 100) throw new ConvexError('Save at most 100 groups.');
    const person = await this.owner(),
      queue = new SharedQueue(this.ctx);
    for (const proof of proofs) {
      await queue.linkPerson(proof.token, proof.memberToken, person);
      const membership = await queue.proveMembership(proof.token, proof.memberToken);
      const link = await this.ctx.db
        .query('personGroupLinks')
        .withIndex('groupMember', (q) =>
          q.eq('groupId', membership.groupId).eq('memberId', membership.memberId),
        )
        .unique();
      const snapshot = await queue.get(proof.token, {
        memberToken: proof.memberToken,
        viewerPerson: person._id,
      });
      const data: VaultCredentials = {
        ...proof,
        memberId: membership.memberId,
        groupKey: snapshot.metadata.notificationGroupId!,
        memberName:
          snapshot.metadata.members.find((row) => row.id === membership.memberId)?.name || '',
      };
      const old = await this.ctx.db
        .query('personGroupVault')
        .withIndex('link', (q) => q.eq('linkId', link!._id))
        .unique();
      const sealed = await sealPrivate(data, vaultBinding(person._id, link!._id));
      if (old)
        await this.ctx.db.patch(old._id, {
          sealed,
          revision: old.revision + 1,
          updatedAt: Date.now(),
        });
      else
        await this.ctx.db.insert('personGroupVault', {
          personId: person._id,
          linkId: link!._id,
          sealed,
          revision: 1,
          updatedAt: Date.now(),
        });
    }
  }
  async restoreGroups() {
    const person = await this.owner();
    return restorePersonGroups(this.ctx, person);
  }
  async offer(mode: 'transfer' | 'sync') {
    const person = await this.owner();
    const links = await this.ctx.db
      .query('personGroupLinks')
      .withIndex('person', (q) => q.eq('personId', person._id))
      .take(101);
    if (links.length > 100) throw new ConvexError('Group recovery needs reconciliation.');
    for (const link of links)
      if (
        !(await this.ctx.db
          .query('personGroupVault')
          .withIndex('link', (q) => q.eq('linkId', link._id))
          .unique())
      )
        throw new ConvexError('Save your group access before pairing this identity.');
    const recent = await this.ctx.db
      .query('identityPairings')
      .withIndex('source', (q) =>
        q.eq('sourcePersonId', person._id).gte('createdAt', Date.now() - 3_600_000),
      )
      .take(11);
    if (recent.length >= 10) throw new ConvexError('Device pairing limit reached. Try later.');
    const token = identityToken(),
      expiresAt = Date.now() + 180_000;
    const id = await this.ctx.db.insert('identityPairings', {
      sourcePersonId: person._id,
      sourceUserId: this.actor.userId,
      sourceSessionId: this.actor.sessionId,
      tokenHash: await identityDigest(token),
      mode,
      state: 'offered',
      createdAt: Date.now(),
      expiresAt,
    });
    return { id, token, expiresAt };
  }
  private async pairing(id: Id<'identityPairings'>) {
    const row = await this.ctx.db.get(id);
    if (!row || row.state === 'cancelled' || row.expiresAt <= Date.now())
      throw new ConvexError('Pairing unavailable.');
    return row;
  }
  private async sourceActive(row: Doc<'identityPairings'>) {
    const session = this.sessions
      ? await this.sessions.active(row.sourceUserId, row.sourceSessionId)
      : await this.ctx.runQuery(components.betterAuth.adapter.findOne, {
          model: 'session',
          where: [
            { field: '_id', value: row.sourceSessionId },
            { field: 'userId', value: row.sourceUserId },
            { field: 'expiresAt', operator: 'gt', value: Date.now() },
          ],
        });
    const person = await this.ctx.db.get(row.sourcePersonId);
    if (
      !session ||
      !person ||
      (await personForSession(this.ctx, row.sourceUserId, row.sourceSessionId)) !==
        row.sourcePersonId ||
      person.deletedAt !== undefined ||
      person.mergingAt !== undefined ||
      Boolean(person.mergedInto)
    )
      throw new ConvexError('The source session is unavailable.');
  }
  async claim(id: Id<'identityPairings'>, token: string) {
    const row = await this.pairing(id);
    if (
      !/^[a-f0-9]{64}$/.test(token) ||
      row.tokenHash !== (await identityDigest(token)) ||
      row.sourceSessionId === this.actor.sessionId
    )
      throw new ConvexError('Pairing unavailable.');
    if (row.targetSessionId) {
      if (row.targetSessionId !== this.actor.sessionId || row.targetUserId !== this.actor.userId)
        throw new ConvexError('Pairing unavailable.');
      return {
        state: row.state,
        confirmation: row.confirmation!,
        hasDestination: Boolean(row.targetPersonId),
      };
    }
    await this.sourceActive(row);
    const current = await findPerson(this.ctx, this.actor.userId, this.actor.sessionId);
    const confirmation = Array.from(crypto.getRandomValues(new Uint8Array(3)), (n) =>
      n.toString(16).padStart(2, '0'),
    )
      .join('')
      .toUpperCase();
    await this.ctx.db.patch(id, {
      targetUserId: this.actor.userId,
      targetSessionId: this.actor.sessionId,
      ...(current ? { targetPersonId: current._id } : {}),
      confirmation,
      state: 'claimed',
    });
    return { state: 'claimed', confirmation, hasDestination: Boolean(current) };
  }
  async approve(id: Id<'identityPairings'>, confirmation: string) {
    const row = await this.pairing(id);
    if (
      row.sourceUserId !== this.actor.userId ||
      row.sourceSessionId !== this.actor.sessionId ||
      row.confirmation !== confirmation ||
      !row.targetSessionId ||
      !['claimed', 'approved'].includes(row.state)
    )
      throw new ConvexError('Confirm the matching code on the source device.');
    await this.sourceActive(row);
    await this.ctx.db.patch(id, { state: 'approved' });
  }
  async acknowledge(id: Id<'identityPairings'>, expectedDestination: Id<'people'> | null) {
    const row = await this.ctx.db.get(id);
    if (
      !row ||
      row.targetSessionId !== this.actor.sessionId ||
      row.targetUserId !== this.actor.userId
    )
      throw new ConvexError('Pairing unavailable.');
    if (row.state === 'completed') return { personId: row.sourcePersonId };
    if (row.state !== 'approved' || row.expiresAt <= Date.now())
      throw new ConvexError('Source approval is required.');
    await this.sourceActive(row);
    const destination = await personForSession(this.ctx, this.actor.userId, this.actor.sessionId);
    if (destination !== expectedDestination || destination !== (row.targetPersonId ?? null))
      throw new ConvexError('Destination changed. Start a new explicit pairing.');
    // Preserve the populated destination as a separately authorized profile.
    if (destination) await grantPersonAccess(this.ctx, this.actor.userId, destination);
    else
      await this.ctx.db.insert('personAuthBindings', {
        authUserId: this.actor.userId,
        personId: row.sourcePersonId,
      });
    await grantPersonAccess(this.ctx, this.actor.userId, row.sourcePersonId);
    await selectPerson(this.ctx, this.actor.userId, this.actor.sessionId, row.sourcePersonId);
    if (row.mode === 'transfer') {
      await rotatePersonGroups(this.ctx, (await this.ctx.db.get(row.sourcePersonId))!);
      if (this.sessions) await this.sessions.revoke(row.sourceSessionId);
      else
        await this.ctx.runMutation(components.betterAuth.adapter.deleteOne, {
          input: { model: 'session', where: [{ field: '_id', value: row.sourceSessionId }] },
        });
      const sourceSelection = await this.ctx.db
        .query('personSessions')
        .withIndex('session', (q) => q.eq('sessionId', row.sourceSessionId))
        .unique();
      if (sourceSelection) await this.ctx.db.delete(sourceSelection._id);
    }
    await appendPrivacyLedger(this.ctx, {
      kind: 'handoff',
      ownerId: row.sourcePersonId,
      otherId: row.targetPersonId,
      authUserId: this.actor.userId,
      sessionId: row.sourceSessionId,
      targetSessionId: this.actor.sessionId,
      handoffMode: row.mode,
    });
    await this.ctx.db.patch(id, { state: 'completed' });
    return { personId: row.sourcePersonId };
  }
  async switchProfile(personId: Id<'people'>, expectedPersonId: Id<'people'>) {
    const current = await this.owner();
    if (
      current._id !== expectedPersonId ||
      !(await maySelectPerson(this.ctx, this.actor.userId, personId))
    )
      throw new ConvexError('Profile selection changed. Review again.');
    await selectPerson(this.ctx, this.actor.userId, this.actor.sessionId, personId);
    return { personId };
  }
}
export async function restorePersonGroups(ctx: QueryCtx | MutationCtx, person: Doc<'people'>) {
  const rows = await ctx.db
    .query('personGroupVault')
    .withIndex('person', (q) => q.eq('personId', person._id))
    .take(101);
  if (rows.length > 100) throw new ConvexError('Group recovery needs reconciliation.');
  const result = [];
  for (const row of rows) {
    const link = await ctx.db.get(row.linkId);
    if (!link || link.personId !== person._id) continue;
    const member = await ctx.db
      .query('members')
      .withIndex('groupKey', (q) => q.eq('groupId', link.groupId).eq('key', link.memberId))
      .unique();
    if (!(await ctx.db.get(link.groupId)) || !member || member.value.suspended) continue;
    const data = await openPrivate<VaultCredentials>(
      row.sealed,
      vaultBinding(person._id, row.linkId),
    );
    // Removed memberships must not be restored from a stale encrypted envelope.
    await new SharedQueue(ctx).proveMembership(data.token, data.memberToken);
    result.push({ ...data, linkId: link._id, revision: row.revision });
  }
  return result;
}
export async function rotatePersonGroups(ctx: MutationCtx, person: Doc<'people'>) {
  const links = await ctx.db
    .query('personGroupLinks')
    .withIndex('person', (q) => q.eq('personId', person._id))
    .take(101);
  if (links.length > 100) throw new ConvexError('Group rotation needs reconciliation.');
  for (const link of links) {
    const group = await ctx.db.get(link.groupId);
    const member = group
      ? await ctx.db
          .query('members')
          .withIndex('groupKey', (q) => q.eq('groupId', link.groupId).eq('key', link.memberId))
          .unique()
      : null;
    if (!group || !member) {
      const stale = await ctx.db
        .query('personGroupVault')
        .withIndex('link', (q) => q.eq('linkId', link._id))
        .unique();
      if (stale) await ctx.db.delete(stale._id);
      await ctx.db.delete(link._id);
      continue;
    }
    const row = await ctx.db
      .query('personGroupVault')
      .withIndex('link', (q) => q.eq('linkId', link._id))
      .unique();
    if (!row) throw new ConvexError('Save all group access before revoking this device.');
    const data = await openPrivate<VaultCredentials>(
      row.sealed,
      vaultBinding(person._id, link._id),
    );
    await new SharedQueue(ctx).proveMembership(data.token, data.memberToken);
    const rotated = await new SharedQueue(ctx).rotatePersonMembership(link._id, person._id);
    const sealed = await sealPrivate({ ...data, ...rotated }, vaultBinding(person._id, link._id));
    await ctx.db.patch(row._id, { sealed, revision: row.revision + 1, updatedAt: Date.now() });
  }
}

export async function moveGroupVault(
  ctx: MutationCtx,
  link: Doc<'personGroupLinks'>,
  targetId: Id<'people'>,
) {
  const row = await ctx.db
    .query('personGroupVault')
    .withIndex('link', (q) => q.eq('linkId', link._id))
    .unique();
  if (!row) throw new ConvexError('Save this profile’s group access before merging.');
  const data = await openPrivate<VaultCredentials>(
    row.sealed,
    vaultBinding(link.personId, link._id),
  );
  const sealed = await sealPrivate(data, vaultBinding(targetId, link._id));
  await ctx.db.patch(row._id, {
    personId: targetId,
    sealed,
    revision: row.revision + 1,
    updatedAt: Date.now(),
  });
  await ctx.db.patch(link._id, { personId: targetId });
}
