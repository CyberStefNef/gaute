'use node';
import { Expo, type ExpoPushReceipt, type ExpoPushTicket } from 'expo-server-sdk';
import { Agent } from 'undici';
import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import { internal } from './_generated/api';
const args = { id: v.id('pushDeliveries') };
export const deliver = internalAction({
  args,
  handler: async (ctx, input) => {
    const job = await ctx.runMutation(internal.push.claim, input);
    if (!job) return;
    const completion = { ...input, attempt: job.deliveryAttempt };
    const agent = new Agent({ connectTimeout: 10000, headersTimeout: 10000, bodyTimeout: 10000 });
    const expo = new Expo({
      httpAgent: agent,
      accessToken: process.env.EXPO_ACCESS_TOKEN,
      maxConcurrentRequests: 1,
    });
    try {
      const nb = job.language === 'nb',
        invite = job.event.kind === 'come-here';
      const notification = {
        to: job.token,
        title: invite ? (nb ? 'Kom hit!' : 'Come here!') : nb ? 'Ny innsjekking' : 'Group check-in',
        body: nb
          ? `${job.event.memberName} ${invite ? 'vil møte deg på' : 'har sjekket inn på'} ${job.event.venueName}.`
          : `${job.event.memberName} ${invite ? 'wants you to join them at' : 'checked in at'} ${job.event.venueName}.`,
        data: { groupId: job.groupKey, notificationId: job.event.id, venueId: job.event.venueId },
        sound: 'default' as const,
        channelId: 'group-activity',
        ttl: 3600,
      };
      const result = job.ticketId
        ? await expo.getPushNotificationReceiptsAsync([job.ticketId])
        : await expo.sendPushNotificationsAsync([notification]);
      const ticket = job.ticketId
        ? (result as Record<string, ExpoPushReceipt>)[job.ticketId]
        : (result as ExpoPushTicket[])[0];
      await ctx.runMutation(internal.push.finish, {
        ...completion,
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
                ].includes(ticket.details?.error || ''),
              unregister: ticket?.details?.error === 'DeviceNotRegistered',
            }),
      });
    } catch {
      await ctx.runMutation(internal.push.finish, { ...completion, retry: true });
    } finally {
      await agent.close();
    }
  },
});
