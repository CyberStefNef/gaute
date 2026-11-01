export type IdentityGroupAccess = {
  token: string;
  memberToken: string;
  adminToken?: string;
  memberId: string;
  memberName: string;
  groupKey: string;
};
// A merged owner may retain two genuine memberships in one evening. Prefer the
// device's existing member (and its outbox); retain every other permission in the
// server vault for an explicit membership selection.
export function chooseDeviceGroupAccess(
  rows: IdentityGroupAccess[],
  preferred: (token: string) => string | undefined,
) {
  const groups = new Map<string, IdentityGroupAccess[]>();
  for (const row of rows) groups.set(row.token, [...(groups.get(row.token) ?? []), row]);
  return [...groups.entries()].map(
    ([token, entries]) =>
      entries.find((row) => row.memberId === preferred(token)) ??
      entries.find((row) => row.adminToken) ??
      entries[0],
  );
}
