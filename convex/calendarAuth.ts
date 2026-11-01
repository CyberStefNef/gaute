'use node';
import { randomBytes, createHash } from 'node:crypto';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import { v, ConvexError } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { action, internalAction } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import type { ConsentOwner } from './calendarConsent';
import { openCalendarCredential, sealCalendarCredential } from '../server/calendar/credentials';
import { GOOGLE_CALENDAR_SCOPE, googleCalendarRequest } from '../server/calendar/google';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function client(requireEnabled = true) {
  if (process.env.GAUTE_RESTORE_MODE === '1')
    throw new ConvexError('Calendar work is paused during restoration.');
  const clientId = process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID,
    clientSecret = process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET,
    redirectUri = process.env.GAUTE_GOOGLE_CALENDAR_REDIRECT_URI;
  if (
    !clientId ||
    !clientSecret ||
    !redirectUri ||
    (requireEnabled && process.env.GAUTE_CALENDAR_SYNC_ENABLED !== '1')
  )
    throw new ConvexError('Google Calendar is not available yet.');
  const redirect = new URL(redirectUri);
  if (
    redirect.protocol !== 'https:' &&
    !(redirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(redirect.hostname))
  )
    throw new ConvexError('Calendar authorization is not configured.');
  return new OAuth2Client({
    clientId,
    clientSecret,
    redirectUri,
    transporterOptions: { timeout: 20_000, retry: false },
  });
}
export const begin = action({
  args: {
    returnTo: v.union(v.literal('web'), v.literal('gaute'), v.literal('gaute-dev')),
    timeZone: v.string(),
    connectionId: v.optional(v.id('calendarConnections')),
    expectedPersonId: v.optional(v.id('people')),
  },
  handler: async (ctx, input): Promise<{ url: string; consentId: Id<'calendarConsents'> }> => {
    const owner = await ctx.runQuery(
      makeFunctionReference<
        'query',
        {
          connectionId?: Id<'calendarConnections'>;
          expectedPersonId?: Id<'people'>;
        },
        ConsentOwner
      >('calendarConsent:owner'),
      {
        ...(input.connectionId ? { connectionId: input.connectionId } : {}),
        ...(input.expectedPersonId ? { expectedPersonId: input.expectedPersonId } : {}),
      },
    );
    const oauth = client(),
      state = randomBytes(32).toString('base64url'),
      stateHash = hash(state),
      verifier = await oauth.generateCodeVerifierAsync();
    const consentId = await ctx.runMutation(
      makeFunctionReference<'mutation'>('calendarConsent:create'),
      {
        ownerId: owner.personId,
        authUserId: owner.userId,
        sessionId: owner.sessionId,
        stateHash,
        verifier: sealCalendarCredential(verifier.codeVerifier, `google-consent:${stateHash}`),
        returnTo: input.returnTo,
        timeZone: input.timeZone,
        ...(owner.connection
          ? { connectionId: owner.connection._id, calendarId: owner.connection.calendarId }
          : {}),
      },
    );
    return {
      consentId,
      url: oauth.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: [GOOGLE_CALENDAR_SCOPE],
        include_granted_scopes: false,
        state,
        code_challenge: verifier.codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      }),
    };
  },
});
export const finish = internalAction({
  args: { state: v.string(), code: v.optional(v.string()), cancelled: v.boolean() },
  handler: async (
    ctx,
    input,
  ): Promise<{
    returnTo: 'web' | 'gaute' | 'gaute-dev';
    consentId: Id<'calendarConsents'>;
  } | null> => {
    if (!/^[A-Za-z\d_-]{43}$/.test(input.state) || (input.code && input.code.length > 4096))
      return null;
    const consent = await ctx.runMutation(
      makeFunctionReference<
        'mutation',
        { stateHash: string; cancelled: boolean },
        Doc<'calendarConsents'> | null
      >('calendarConsent:claim'),
      { stateHash: hash(input.state), cancelled: input.cancelled || !input.code },
    );
    if (!consent) return null;
    const result = { returnTo: consent.returnTo, consentId: consent._id };
    if (consent.phase === 'failed') return result;
    let stage: 'provider' | 'setup-interrupted' | 'account-mismatch' = 'setup-interrupted';
    try {
      const oauth = client();
      const { tokens } = await oauth.getToken({
        code: input.code!,
        codeVerifier: openCalendarCredential(
          consent.verifier!,
          `google-consent:${consent.stateHash}`,
        ),
      });
      const protectedGrant = tokens.refresh_token || tokens.access_token;
      if (!protectedGrant) {
        stage = 'provider';
        throw Error('No usable credential was returned.');
      }
      const saved = await ctx.runMutation(
        makeFunctionReference<'mutation'>('calendarConsent:saveGrant'),
        {
          id: consent._id,
          grant: sealCalendarCredential(protectedGrant, `google-consent-grant:${consent._id}`),
        },
      );
      if (!saved) return result;
      if (!tokens.refresh_token || tokens.scope?.trim() !== GOOGLE_CALENDAR_SCOPE) {
        stage = 'provider';
        throw Error('The required isolated offline grant was not returned.');
      }
      oauth.setCredentials(tokens);
      await ctx.runMutation(
        makeFunctionReference<'mutation'>('calendarConsent:creatingDestination'),
        { id: consent._id },
      );
      const request = googleCalendarRequest(oauth);
      let calendarId = consent.calendarId;
      if (calendarId) {
        stage = 'account-mismatch';
        const check = await request({
          method: 'GET',
          url: `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}`,
        });
        if (check.status !== 200 || (check.data as { id?: string })?.id !== calendarId)
          throw Error('The original destination is unavailable to this grant.');
      } else {
        stage = 'setup-interrupted';
        const created = await request({
          method: 'POST',
          url: 'https://www.googleapis.com/calendar/v3/calendars',
          data: {
            summary: 'Gaute',
            description: 'Plans you connect from Gaute.',
            timeZone: consent.timeZone,
          },
        });
        calendarId = (created.data as { id?: string })?.id;
        if (created.status !== 200 || !calendarId || calendarId === 'primary')
          throw Error('The dedicated destination could not be verified.');
      }
      const ready = await ctx.runMutation(
        makeFunctionReference<'mutation'>('calendarConsent:destination'),
        { id: consent._id, calendarId },
      );
      if (!ready) return result;
      await ctx.runMutation(makeFunctionReference<'mutation'>('calendarConsent:install'), {
        id: consent._id,
        credential: sealCalendarCredential(
          tokens.refresh_token,
          `google:${consent.ownerId}:${calendarId}`,
        ),
      });
    } catch (error) {
      const category = (error as { response?: { data?: { error?: string } } }).response?.data
        ?.error;
      if (['invalid_grant', 'access_denied', 'invalid_client'].includes(category ?? ''))
        stage = 'provider';
      // Provider errors can embed auth codes, tokens and request configuration.
      // Persist only a category; never return/log the exception or raw response.
      await ctx.runMutation(makeFunctionReference<'mutation'>('calendarConsent:fail'), {
        id: consent._id,
        failure: stage,
      });
    }
    return result;
  },
});
export const cancel = action({
  args: {
    consentId: v.id('calendarConsents'),
    expectedPersonId: v.optional(v.id('people')),
  },
  handler: (ctx, { consentId, expectedPersonId }) =>
    ctx.runMutation(makeFunctionReference<'mutation'>('calendarConsent:cancel'), {
      id: consentId,
      ...(expectedPersonId ? { expectedPersonId } : {}),
    }),
});
export const disconnect = action({
  args: {
    connectionId: v.id('calendarConnections'),
    keepEntries: v.literal(true),
    expectedPersonId: v.optional(v.id('people')),
  },
  handler: async (ctx, args) => {
    await ctx.runMutation(makeFunctionReference<'mutation'>('calendarConsent:stop'), args);
    return { disconnected: true };
  },
});
export const revoke = internalAction({
  args: { id: v.id('calendarRevocations') },
  handler: async (ctx, { id }): Promise<void> => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const job = await ctx.runMutation(
      makeFunctionReference<
        'mutation',
        { id: Id<'calendarRevocations'> },
        (Doc<'calendarRevocations'> & { attempt: number }) | null
      >('calendarConsent:claimRevocation'),
      { id },
    );
    if (!job?.credential) return;
    let success = false;
    try {
      const token = openCalendarCredential(
        job.credential,
        `google:${job.credentialOwnerId ?? job.ownerId}:${job.calendarId}`,
      );
      const reply = await new OAuth2Client({
        transporterOptions: { timeout: 15_000, retry: false },
      }).revokeToken(token);
      success = reply.status === 200;
    } catch (error) {
      const reply = (error as { response?: { status?: number; data?: { error?: string } } })
        .response;
      success = reply?.status === 400 && reply.data?.error === 'invalid_token';
    }
    await ctx.runMutation(makeFunctionReference<'mutation'>('calendarConsent:finishRevocation'), {
      id,
      attempt: job.attempt,
      success,
    });
  },
});

export const cleanupSetup = internalAction({
  args: { id: v.id('calendarConsents') },
  handler: async (ctx, { id }): Promise<void> => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const job = await ctx.runMutation(
      makeFunctionReference<
        'mutation',
        { id: Id<'calendarConsents'> },
        (Doc<'calendarConsents'> & { attempt: number }) | null
      >('calendarConsent:claimSetupCleanup'),
      { id },
    );
    if (!job?.grant) return;
    let success = false;
    try {
      const token = openCalendarCredential(job.grant, `google-consent-grant:${job._id}`);
      if (!job.connectionId && job.calendarId) {
        // This destination was created by this failed setup and was never
        // installed. No existing reconnected calendar is deleted here.
        const oauth = client(false);
        oauth.setCredentials({ refresh_token: token });
        const reply = await googleCalendarRequest(oauth)({
          method: 'DELETE',
          url: `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(job.calendarId)}`,
        });
        if (![204, 404, 410].includes(reply.status)) throw Error('Destination cleanup pending.');
      }
      try {
        const reply = await new OAuth2Client({
          transporterOptions: { timeout: 15000, retry: false },
        }).revokeToken(token);
        success = reply.status === 200;
      } catch (error) {
        const reply = (error as { response?: { status?: number; data?: { error?: string } } })
          .response;
        success = reply?.status === 400 && reply.data?.error === 'invalid_token';
      }
    } catch {
      /* No provider exception or credential is logged. */
    }
    await ctx.runMutation(makeFunctionReference<'mutation'>('calendarConsent:finishSetupCleanup'), {
      id,
      attempt: job.attempt,
      success,
    });
  },
});
