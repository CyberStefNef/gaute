import type { Metadata } from './queue';
import type { SharedItem } from '../../src/lib/shared-protocol';

export const memberNameKey = (name: string) =>
  name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// Registration order is the members array order: later registrations replace
// earlier records for the same display name. Old credentials remain aliases.
export function cleanupMembers(metadata: Metadata, items: SharedItem[]) {
  const placeholders = metadata.members.filter(
    (member) =>
      member.id === metadata.adminMemberId &&
      /^(Host|Vert|Group member)$/.test(member.name) &&
      metadata.members.some(
        (other) => other.id !== member.id && !/^(Host|Vert|Group member)$/.test(other.name),
      ),
  );
  const registered = metadata.members.filter((member) => !placeholders.includes(member));
  const latest = new Map(registered.map((member) => [memberNameKey(member.name), member]));
  const canonical = new Map(
    registered.map((member) => [member.id, latest.get(memberNameKey(member.name))!.id]),
  );
  const removed = registered.filter((member) => canonical.get(member.id) !== member.id);
  if (!removed.length && !placeholders.length)
    return { removed: 0, changedItemIds: [] as string[] };
  const id = (value: string) => canonical.get(value) || value;
  const aliases = (metadata.memberAliases || []).map((alias) => ({
    ...alias,
    memberId: id(alias.memberId),
  }));
  for (const member of removed)
    aliases.push({ id: member.id, tokenHash: member.tokenHash, memberId: id(member.id) });
  metadata.memberAliases = aliases;
  metadata.inactiveMembers = [
    ...(metadata.inactiveMembers || []),
    ...placeholders.map((member) => ({ ...member, name: '' })),
  ];
  metadata.members = registered.filter((member) => id(member.id) === member.id);
  metadata.adminMemberId = id(metadata.adminMemberId);
  const changedItemIds: string[] = [];
  for (const item of items) {
    if (!item.beerCounts || !removed.some((member) => member.id in item.beerCounts!)) continue;
    const counts: Record<string, number> = {};
    for (const [memberId, count] of Object.entries(item.beerCounts))
      counts[id(memberId)] = (counts[id(memberId)] || 0) + count;
    if (Object.values(counts).some((count) => count > 999))
      throw new Error('Merged beer count exceeds the per-bar limit');
    item.beerCounts = counts;
    changedItemIds.push(item.id);
  }
  for (const round of metadata.rounds) {
    round.eligibleMemberIds = [...new Set(round.eligibleMemberIds.map(id))];
    const scores: Record<string, number> = {};
    // Keep the latest registration's score if both identities already voted.
    for (const [memberId, score] of Object.entries(round.scores))
      if (id(memberId) !== memberId) scores[id(memberId)] = score;
    for (const [memberId, score] of Object.entries(round.scores))
      if (id(memberId) === memberId) scores[memberId] = score;
    round.scores = scores;
    if (round.eligibleMemberIds.every((memberId) => scores[memberId] !== undefined))
      round.status = 'revealed';
  }
  const state = metadata.paymentRounds;
  if (state) {
    const active = new Set(metadata.members.map((member) => member.id));
    const order = [...new Set(state.order.map(id))].filter((memberId) => active.has(memberId));
    const next = [...state.order.slice(state.nextIndex), ...state.order.slice(0, state.nextIndex)]
      .map(id)
      .find((memberId) => active.has(memberId));
    const counts: Record<string, number> = {};
    for (const [memberId, count] of Object.entries(state.counts))
      counts[id(memberId)] = (counts[id(memberId)] || 0) + count;
    metadata.paymentRounds = {
      ...state,
      order,
      counts,
      nextIndex: Math.max(0, order.indexOf(next || '')),
      version: state.version + 1,
      ...(state.lastPayment
        ? {
            lastPayment: {
              ...state.lastPayment,
              memberId: id(state.lastPayment.memberId),
              previousIndex: Math.max(
                0,
                order.indexOf(id(state.order[state.lastPayment.previousIndex])),
              ),
            },
          }
        : {}),
    };
  }
  return { removed: removed.length + placeholders.length, changedItemIds };
}
