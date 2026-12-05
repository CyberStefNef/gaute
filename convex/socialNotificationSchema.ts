import { defineTable } from 'convex/server';
import { v } from 'convex/values';
export const notificationAlerts = v.object({
  invitations: v.boolean(),
  reminders: v.boolean(),
  checkIns: v.boolean(),
  // Missing means on: preferences saved before cheers existed.
  cheers: v.optional(v.boolean()),
});
export const notificationQuiet = v.object({
  enabled: v.boolean(),
  startsMinute: v.number(),
  endsMinute: v.number(),
  timeZone: v.string(),
});
export const socialNotificationTables = {
  socialPushTokens: defineTable({
    token: v.string(),
    deviceId: v.id('socialDevices'),
    ownerId: v.id('people'),
  })
    .index('token', ['token'])
    .index('owner', ['ownerId']),
  socialNotificationPreferences: defineTable({
    ownerId: v.id('people'),
    alerts: notificationAlerts,
    quiet: notificationQuiet,
    updatedAt: v.number(),
  }).index('owner', ['ownerId']),
  socialDevices: defineTable({
    ownerId: v.id('people'),
    sessionId: v.string(),
    authUserId: v.string(),
    token: v.string(),
    language: v.string(),
    registrationRevision: v.optional(v.number()),
    allAlertsChosen: v.optional(v.boolean()),
    enabled: v.boolean(),
    updatedAt: v.number(),
  })
    .index('owner', ['ownerId'])
    .index('session', ['sessionId'])
    .index('token', ['token']),
  socialPushJobs: defineTable({
    ownerId: v.id('people'),
    deviceId: v.id('socialDevices'),
    inboxId: v.id('socialInbox'),
    attempts: v.number(),
    nextAt: v.number(),
    expiresAt: v.number(),
    leaseUntil: v.optional(v.number()),
    ticketId: v.optional(v.string()),
    submittedToken: v.optional(v.string()),
    submittedRegistrationRevision: v.optional(v.number()),
  })
    .index('due', ['nextAt'])
    .index('deviceInbox', ['deviceId', 'inboxId'])
    .index('owner', ['ownerId'])
    .index('device', ['deviceId']),
};
