'use node';
import { Expo, type ExpoPushReceipt, type ExpoPushTicket } from 'expo-server-sdk';
import { Agent } from 'undici';
import { v } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { internalAction } from './_generated/server';
export const deliver = internalAction({
  args: { id: v.id('socialPushJobs') },
  handler: async (ctx, input) => {
    if (process.env.GAUTE_RESTORE_MODE === '1') return;
    const job = await ctx.runMutation(
      makeFunctionReference<'mutation'>('socialNotifications:claim'),
      input,
    );
    if (!job) return;
    const attempt = {
      ...input,
      attempt: job.attempt,
      token: job.token,
      registrationRevision: job.registrationRevision,
    };
    const finish = makeFunctionReference<'mutation'>('socialNotifications:finish');
    const agent = new Agent({ connectTimeout: 10000, headersTimeout: 10000, bodyTimeout: 10000 }),
      expo = new Expo({
        httpAgent: agent,
        accessToken: process.env.EXPO_ACCESS_TOKEN,
        maxConcurrentRequests: 1,
      });
    try {
      // Current authorization is checked immediately before submission. Payloads
      // contain no actor, venue, event title or reusable link. Opening always reads
      // the authenticated inbox again, including after removal or session revocation.
      const nb = job.language === 'nb';
      const result = job.ticketId
        ? await expo.getPushNotificationReceiptsAsync([job.ticketId])
        : await expo.sendPushNotificationsAsync([
            {
              to: job.token,
              title: nb ? 'Oppdatering fra Gaute' : 'Gaute update',
              body: nb ? 'Åpne Gaute for å se oppdateringen.' : 'Open Gaute to view the update.',
              data: { socialInbox: true },
              channelId: 'social-activity',
              sound: 'default',
              ttl: Math.max(1, Math.floor((job.expiresAt - Date.now()) / 1000)),
            },
          ]);
      const ticket = job.ticketId
        ? (result as Record<string, ExpoPushReceipt>)[job.ticketId]
        : (result as ExpoPushTicket[])[0];
      await ctx.runMutation(finish, {
        ...attempt,
        ...(ticket?.status === 'ok'
          ? !job.ticketId
            ? { ticketId: 'id' in ticket ? ticket.id : undefined }
            : {}
          : {
              retry:
                !ticket ||
                ![
                  'DeviceNotRegistered',
                  'MessageTooBig',
                  'MismatchSenderId',
                  'InvalidCredentials',
                ].includes(ticket.details?.error ?? ''),
              unregister: ticket?.details?.error === 'DeviceNotRegistered',
            }),
      });
    } catch {
      await ctx.runMutation(finish, { ...attempt, retry: true });
    } finally {
      await agent.close();
    }
  },
});
