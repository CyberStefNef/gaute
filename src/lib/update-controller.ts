type UpdateClient = {
  checkForUpdateAsync: () => Promise<{
    isAvailable: boolean;
    isRollBackToEmbedded: boolean;
    reason?: string;
  }>;
  fetchUpdateAsync: () => Promise<{ isNew: boolean; isRollBackToEmbedded: boolean }>;
};
type UpdateResult =
  | 'current'
  | 'ready'
  | 'rollback'
  | 'native'
  | 'downloading'
  | 'failed'
  | 'unavailable';
type UpdateState = {
  isUpdatePending?: boolean;
  isDownloading?: boolean;
  isRollBackToEmbedded?: boolean;
  isEmergencyLaunch?: boolean;
};
function pendingUpdate(state?: UpdateState): 'ready' | 'rollback' | 'downloading' | undefined {
  if (state?.isUpdatePending) return state.isRollBackToEmbedded ? 'rollback' : 'ready';
  return state?.isDownloading ? 'downloading' : undefined;
}

/** Share one check/download across Settings and foreground checks. Never restart implicitly. */
export function createUpdateChecker(
  client: UpdateClient,
  nativeUpgradeAvailable?: () => Promise<boolean>,
  getState?: () => UpdateState,
) {
  let pending: Promise<UpdateResult> | undefined;
  async function check(): Promise<UpdateResult> {
    let nativeCheckError: unknown;
    try {
      if (await nativeUpgradeAvailable?.()) return 'native';
    } catch (error) {
      nativeCheckError = error;
    }
    const alreadyPending = pendingUpdate(getState?.());
    if (alreadyPending) return alreadyPending;
    const result = await client.checkForUpdateAsync();
    // Rollbacks deliberately have isAvailable=false and isNew=false.
    if (!result.isAvailable && !result.isRollBackToEmbedded) {
      const pending = pendingUpdate(getState?.());
      if (pending) return pending;
      if (result.reason === 'updatePreviouslyFailed' || getState?.().isEmergencyLaunch)
        return 'failed';
      if (result.reason?.startsWith('rollback')) return 'unavailable';
      if (nativeCheckError) throw nativeCheckError;
      return 'current';
    }
    const fetched = await client.fetchUpdateAsync();
    if (fetched.isRollBackToEmbedded) return 'rollback';
    if (!fetched.isNew && nativeCheckError) throw nativeCheckError;
    return fetched.isNew ? 'ready' : (pendingUpdate(getState?.()) ?? 'unavailable');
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
