export type RoundPayments = {
  generation?: string;
  order: string[];
  nextIndex: number;
  version: number;
  counts: Record<string, number>;
  lastPayment?: { id: string; memberId: string; previousIndex: number };
};
export class RoundPaymentError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export type RoundPaymentAction = { action?: unknown; id?: unknown; expectedVersion?: unknown };

export function startRoundPayments(memberIds: string[], random: () => number): RoundPayments {
  if (memberIds.length < 2)
    throw new RoundPaymentError(400, 'At least two group members are needed to start rounds.');
  const order = [...memberIds];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { order, nextIndex: 0, version: 0, counts: {} };
}

// New members join the end of the saved order; existing turns never reshuffle.
export function includeRoundMembers(state: RoundPayments, memberIds: string[]): RoundPayments {
  const added = memberIds.filter((id) => !state.order.includes(id));
  return added.length ? { ...state, order: [...state.order, ...added] } : state;
}

export function updateRoundPayments(
  state: RoundPayments,
  input: RoundPaymentAction,
): RoundPayments {
  if (input.action === 'paid' && state.lastPayment && input.id === state.lastPayment.id)
    return state;
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion !== state.version) {
    throw new RoundPaymentError(409, 'The round order changed. Check who pays next and try again.');
  }
  if (input.action === 'paid') {
    if (typeof input.id !== 'string' || !/^[a-zA-Z0-9-]{1,120}$/.test(input.id))
      throw new RoundPaymentError(400, 'Payment ID required.');
    const memberId = state.order[state.nextIndex];
    const count = state.counts[memberId] || 0;
    if (count >= 9999) throw new RoundPaymentError(400, 'Round counter limit reached.');
    return {
      ...state,
      version: state.version + 1,
      nextIndex: (state.nextIndex + 1) % state.order.length,
      counts: { ...state.counts, [memberId]: count + 1 },
      lastPayment: { id: input.id, memberId, previousIndex: state.nextIndex },
    };
  }
  if (input.action === 'undo' && state.lastPayment && input.id === state.lastPayment.id) {
    const last = state.lastPayment;
    return {
      ...state,
      version: state.version + 1,
      nextIndex: last.previousIndex,
      counts: {
        ...state.counts,
        [last.memberId]: Math.max(0, (state.counts[last.memberId] || 0) - 1),
      },
      lastPayment: undefined,
    };
  }
  throw new RoundPaymentError(400, 'No matching round to undo.');
}
