const action = (input: unknown) => (input as { action?: unknown } | undefined)?.action;

/** These group calls only reduce disclosure, so Ghost mode must never hold them back. */
export function reducesDisclosure(method: unknown, input: unknown) {
  return (
    (method === 'lifecycle' && (action(input) === 'end' || action(input) === 'leave')) ||
    method === 'deleteMembership' ||
    (method === 'presence' && (input as { venueId?: unknown } | undefined)?.venueId === null) ||
    (method === 'notifications' && (action(input) === 'read' || action(input) === 'unsubscribe')) ||
    (method === 'safety' && (action(input) === 'block' || action(input) === 'report'))
  );
}
