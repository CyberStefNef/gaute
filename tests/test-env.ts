/** Synthetic Google Calendar configuration: its presence enables calendar sync. */
export const CALENDAR_ENV = {
  GAUTE_GOOGLE_CALENDAR_CLIENT_ID: 'synthetic-client',
  GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET: 'synthetic-secret',
  GAUTE_GOOGLE_CALENDAR_REDIRECT_URI: 'http://localhost/calendar/callback',
  GAUTE_CALENDAR_TOKEN_KEYS: JSON.stringify({
    active: 'synthetic',
    keys: { synthetic: Buffer.alloc(32, 7).toString('base64') },
  }),
};
/** Set environment values for one test and restore them afterwards. */
export function withEnv(
  context: { after: (fn: () => void) => void },
  values: Record<string, string | undefined>,
) {
  const prior = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const assign = (entries: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(entries))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  };
  assign(values);
  context.after(() => assign(prior));
}
