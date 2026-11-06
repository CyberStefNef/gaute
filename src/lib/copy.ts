export const PRICE_REFRESH_FAILED = 'Price refresh failed';
// Price loading and retry belong to the empty state or the refresh menu. Keep
// the header available for notices that affect saving personal data.
export const needsSyncNotice = (message: string) =>
  !['', 'Saved prices', 'Prices synced', 'Loading prices…', PRICE_REFRESH_FAILED].includes(message);
