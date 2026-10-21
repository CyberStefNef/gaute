type UpdateClient = {
  checkForUpdateAsync: () => Promise<{ isAvailable: boolean; isRollBackToEmbedded: boolean }>;
  fetchUpdateAsync: () => Promise<{ isNew: boolean; isRollBackToEmbedded: boolean }>;
};
type UpdateResult = 'current' | 'ready' | 'rollback' | 'native';

/** Share one check/download across Settings and foreground checks. Never restart implicitly. */
export function createUpdateChecker(
  client: UpdateClient,
  nativeUpgradeAvailable?: () => Promise<boolean>,
) {
  let pending: Promise<UpdateResult> | undefined;
  async function check(): Promise<UpdateResult> {
    let nativeCheckError: unknown;
    try {
      if (await nativeUpgradeAvailable?.()) return 'native';
    } catch (error) {
      nativeCheckError = error;
    }
    const result = await client.checkForUpdateAsync();
    // Rollbacks deliberately have isAvailable=false and isNew=false.
    if (!result.isAvailable && !result.isRollBackToEmbedded) {
      if (nativeCheckError) throw nativeCheckError;
      return 'current';
    }
    const fetched = await client.fetchUpdateAsync();
    if (fetched.isRollBackToEmbedded) return 'rollback';
    if (!fetched.isNew && nativeCheckError) throw nativeCheckError;
    return fetched.isNew ? 'ready' : 'current';
  }
  return () => {
    if (!pending) pending = check().finally(() => (pending = undefined));
    return pending;
  };
}

export async function restartAfterSaving(save: () => Promise<void>, reload: () => Promise<void>) {
  await save();
  await reload();
}
