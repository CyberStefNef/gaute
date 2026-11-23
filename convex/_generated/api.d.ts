/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as achievementModel from "../achievementModel.js";
import type * as auth from "../auth.js";
import type * as calendarAuth from "../calendarAuth.js";
import type * as calendarConnections from "../calendarConnections.js";
import type * as calendarConsent from "../calendarConsent.js";
import type * as calendarDelivery from "../calendarDelivery.js";
import type * as calendarSchema from "../calendarSchema.js";
import type * as calendarSync from "../calendarSync.js";
import type * as calendarWorker from "../calendarWorker.js";
import type * as community from "../community.js";
import type * as communityModel from "../communityModel.js";
import type * as communitySchema from "../communitySchema.js";
import type * as crons from "../crons.js";
import type * as error from "../error.js";
import type * as eveningModel from "../eveningModel.js";
import type * as eventCalendarProjection from "../eventCalendarProjection.js";
import type * as eventModel from "../eventModel.js";
import type * as eventPolicy from "../eventPolicy.js";
import type * as eventSchema from "../eventSchema.js";
import type * as events from "../events.js";
import type * as gameCatalogue from "../gameCatalogue.js";
import type * as gameCatalogueParse from "../gameCatalogueParse.js";
import type * as gameCatalogueStore from "../gameCatalogueStore.js";
import type * as gameLimits from "../gameLimits.js";
import type * as gameModel from "../gameModel.js";
import type * as gameSandbox from "../gameSandbox.js";
import type * as gameSchema from "../gameSchema.js";
import type * as games from "../games.js";
import type * as groupPrivacy from "../groupPrivacy.js";
import type * as groupPrivacyPolicy from "../groupPrivacyPolicy.js";
import type * as groups from "../groups.js";
import type * as http from "../http.js";
import type * as identity from "../identity.js";
import type * as identityMerge from "../identityMerge.js";
import type * as identityModel from "../identityModel.js";
import type * as identitySchema from "../identitySchema.js";
import type * as memoryModel from "../memoryModel.js";
import type * as model from "../model.js";
import type * as moderation from "../moderation.js";
import type * as openEveningModel from "../openEveningModel.js";
import type * as openEvenings from "../openEvenings.js";
import type * as ownerMutation from "../ownerMutation.js";
import type * as people from "../people.js";
import type * as personIdentity from "../personIdentity.js";
import type * as personLiveStatus from "../personLiveStatus.js";
import type * as personSchema from "../personSchema.js";
import type * as personalData from "../personalData.js";
import type * as personalDeletion from "../personalDeletion.js";
import type * as privacyLedger from "../privacyLedger.js";
import type * as privacyReplayPlan from "../privacyReplayPlan.js";
import type * as privacySecurity from "../privacySecurity.js";
import type * as privateEnvelope from "../privateEnvelope.js";
import type * as privateSync from "../privateSync.js";
import type * as push from "../push.js";
import type * as pushDelivery from "../pushDelivery.js";
import type * as pushText from "../pushText.js";
import type * as queueProjection from "../queueProjection.js";
import type * as queueState from "../queueState.js";
import type * as records from "../records.js";
import type * as retention from "../retention.js";
import type * as retentionSchema from "../retentionSchema.js";
import type * as sharingPolicy from "../sharingPolicy.js";
import type * as social from "../social.js";
import type * as socialInboxPolicy from "../socialInboxPolicy.js";
import type * as socialModel from "../socialModel.js";
import type * as socialNotificationModel from "../socialNotificationModel.js";
import type * as socialNotificationSchema from "../socialNotificationSchema.js";
import type * as socialNotifications from "../socialNotifications.js";
import type * as socialOperations from "../socialOperations.js";
import type * as socialPolicy from "../socialPolicy.js";
import type * as socialPushDelivery from "../socialPushDelivery.js";
import type * as socialSafety from "../socialSafety.js";
import type * as socialSafetyModel from "../socialSafetyModel.js";
import type * as socialSchema from "../socialSchema.js";
import type * as validation from "../validation.js";
import type * as vendor_quickjs_module from "../vendor/quickjs_module.js";
import type * as venueIdentity from "../venueIdentity.js";
import type * as yearModel from "../yearModel.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  achievementModel: typeof achievementModel;
  auth: typeof auth;
  calendarAuth: typeof calendarAuth;
  calendarConnections: typeof calendarConnections;
  calendarConsent: typeof calendarConsent;
  calendarDelivery: typeof calendarDelivery;
  calendarSchema: typeof calendarSchema;
  calendarSync: typeof calendarSync;
  calendarWorker: typeof calendarWorker;
  community: typeof community;
  communityModel: typeof communityModel;
  communitySchema: typeof communitySchema;
  crons: typeof crons;
  error: typeof error;
  eveningModel: typeof eveningModel;
  eventCalendarProjection: typeof eventCalendarProjection;
  eventModel: typeof eventModel;
  eventPolicy: typeof eventPolicy;
  eventSchema: typeof eventSchema;
  events: typeof events;
  gameCatalogue: typeof gameCatalogue;
  gameCatalogueParse: typeof gameCatalogueParse;
  gameCatalogueStore: typeof gameCatalogueStore;
  gameLimits: typeof gameLimits;
  gameModel: typeof gameModel;
  gameSandbox: typeof gameSandbox;
  gameSchema: typeof gameSchema;
  games: typeof games;
  groupPrivacy: typeof groupPrivacy;
  groupPrivacyPolicy: typeof groupPrivacyPolicy;
  groups: typeof groups;
  http: typeof http;
  identity: typeof identity;
  identityMerge: typeof identityMerge;
  identityModel: typeof identityModel;
  identitySchema: typeof identitySchema;
  memoryModel: typeof memoryModel;
  model: typeof model;
  moderation: typeof moderation;
  openEveningModel: typeof openEveningModel;
  openEvenings: typeof openEvenings;
  ownerMutation: typeof ownerMutation;
  people: typeof people;
  personIdentity: typeof personIdentity;
  personLiveStatus: typeof personLiveStatus;
  personSchema: typeof personSchema;
  personalData: typeof personalData;
  personalDeletion: typeof personalDeletion;
  privacyLedger: typeof privacyLedger;
  privacyReplayPlan: typeof privacyReplayPlan;
  privacySecurity: typeof privacySecurity;
  privateEnvelope: typeof privateEnvelope;
  privateSync: typeof privateSync;
  push: typeof push;
  pushDelivery: typeof pushDelivery;
  pushText: typeof pushText;
  queueProjection: typeof queueProjection;
  queueState: typeof queueState;
  records: typeof records;
  retention: typeof retention;
  retentionSchema: typeof retentionSchema;
  sharingPolicy: typeof sharingPolicy;
  social: typeof social;
  socialInboxPolicy: typeof socialInboxPolicy;
  socialModel: typeof socialModel;
  socialNotificationModel: typeof socialNotificationModel;
  socialNotificationSchema: typeof socialNotificationSchema;
  socialNotifications: typeof socialNotifications;
  socialOperations: typeof socialOperations;
  socialPolicy: typeof socialPolicy;
  socialPushDelivery: typeof socialPushDelivery;
  socialSafety: typeof socialSafety;
  socialSafetyModel: typeof socialSafetyModel;
  socialSchema: typeof socialSchema;
  validation: typeof validation;
  "vendor/quickjs_module": typeof vendor_quickjs_module;
  venueIdentity: typeof venueIdentity;
  yearModel: typeof yearModel;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
};
