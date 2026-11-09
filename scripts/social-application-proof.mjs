import assert from 'node:assert/strict';
import { ConvexHttpClient } from 'convex/browser';

// Exercise the real application HTTP routes and public Convex APIs after the
// harness loads convex/. No alternative implementation or production target.
export async function proveSocialApplication({ browser, reference, origin, webOrigin = origin }) {
  // Group changes go through the authenticated privacy-checked API only.
  async function groupAction(client, method, credentials, input) {
    const { privacyRevision } = await client.query(reference('social:ghost'), {});
    return client.mutation(reference('groupPrivacy:perform'), {
      ...credentials,
      method,
      ...(input === undefined ? {} : { input }),
      privacyRevision,
      timeZone: 'Europe/Oslo',
    });
  }
  async function guest(name) {
    const device = browser();
    assert.equal((await device.request('/sign-in/anonymous', {})).status, 200);
    const client = await device.client();
    const id = await client.mutation(reference('people:ensure'), {});
    await client.mutation(reference('people:setName'), { displayName: name });
    return { device, client, id };
  }
  const alice = await guest('Application Alice'),
    bob = await guest('Application Bob'),
    carol = await guest('Application Carol');
  assert.equal((await alice.client.query(reference('people:me'), {})).id, alice.id);
  assert.equal(
    await (await alice.device.client()).mutation(reference('people:ensure'), {}),
    alice.id,
  );
  // A real component session, the actual encrypted vault and a populated
  // destination. No test-only ownership mutation is exposed by the application.
  const source = await guest('Identity source'),
    destination = await guest('Identity destination');
  const pairedGroup = await source.client.mutation(reference('groupPrivacy:create'), {
    name: 'Identity source',
  });
  await source.client.mutation(reference('identity:saveGroups'), {
    proofs: [
      {
        token: pairedGroup.token,
        memberToken: pairedGroup.memberToken,
        adminToken: pairedGroup.adminToken,
      },
    ],
  });
  const privateState = {
    version: 1,
    plan: [],
    settings: { appearance: 'dark', language: 'en', city: 'oslo', showRestrictedVenues: false },
    audience: 'private',
  };
  const sync = {
    operationId: 'application-private-sync-proof',
    expectedPersonId: source.id,
    expectedRevision: 0,
    data: privateState,
  };
  await source.client.mutation(reference('privateSync:write'), sync);
  assert.deepEqual(
    (await source.client.query(reference('privateSync:read'), {})).data,
    privateState,
  );
  assert.equal((await destination.client.query(reference('privateSync:read'), {})).data, null);
  const offer = await source.client.mutation(reference('identity:offer'), { mode: 'transfer' });
  const claim = await destination.client.mutation(reference('identity:claim'), {
    id: offer.id,
    token: offer.token,
    confirm: true,
  });
  await assert.rejects(
    destination.client.mutation(reference('identity:acknowledge'), {
      id: offer.id,
      expectedDestination: destination.id,
      credentialsPersisted: true,
    }),
  );
  await source.client.mutation(reference('identity:approve'), {
    id: offer.id,
    confirmation: claim.confirmation,
  });
  const ack = { id: offer.id, expectedDestination: destination.id, credentialsPersisted: true };
  await destination.client.mutation(reference('identity:acknowledge'), ack);
  await destination.client.mutation(reference('identity:acknowledge'), ack);
  assert.equal((await destination.client.query(reference('people:me'), {})).id, source.id);
  assert.deepEqual(
    (await destination.client.query(reference('privateSync:read'), {})).data,
    privateState,
  );
  await assert.rejects(source.client.query(reference('people:me'), {}));
  const access = await destination.client.query(reference('identity:restoreGroups'), {});
  assert.equal(access.length, 1);
  assert.notEqual(access[0].memberToken, pairedGroup.memberToken);
  await assert.rejects(
    destination.client.query(reference('groupPrivacy:snapshot'), {
      token: pairedGroup.token,
      memberToken: pairedGroup.memberToken,
    }),
  );
  assert.equal((await destination.client.query(reference('identity:choices'), {})).length, 2);
  await destination.client.mutation(reference('identity:switchProfile'), {
    personId: destination.id,
    expectedPersonId: source.id,
  });
  assert.equal((await destination.client.query(reference('people:me'), {})).id, destination.id);
  console.log(
    'PASS: actual encrypted private sync, source-approved single-use identity transfer, real source session revocation, group capability rotation and populated-destination profile switching.',
  );

  const mergeReview = await destination.client.query(reference('identityMerge:preview'), {
    sourceId: source.id,
  });
  const mergeInput = {
    sourceId: source.id,
    previewHash: mergeReview.hash,
    operationId: 'application-complete-merge',
    confirm: true,
  };
  await destination.client.mutation(reference('identityMerge:begin'), mergeInput);
  await destination.client.mutation(reference('identityMerge:begin'), mergeInput);
  let mergeProgress;
  const mergeDeadline = Date.now() + 20000;
  do {
    mergeProgress = await destination.client.query(reference('identityMerge:status'), {
      operationId: mergeInput.operationId,
    });
    if (mergeProgress?.state === 'complete' || mergeProgress?.state === 'blocked') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < mergeDeadline);
  assert.equal(mergeProgress?.state, 'complete', JSON.stringify(mergeProgress));
  assert.equal((await destination.client.query(reference('people:me'), {})).id, destination.id);
  assert.equal((await destination.client.query(reference('identity:choices'), {})).length, 1);
  assert.equal((await destination.client.query(reference('identity:restoreGroups'), {})).length, 1);
  assert.deepEqual(
    (await destination.client.query(reference('privateSync:read'), {})).data,
    privateState,
  );
  console.log(
    'PASS: actual authenticated merge accepts an exact reviewed version, retries idempotently, resumes bounded phases, preserves private sync and group roles, and resolves to one canonical profile.',
  );

  assert.deepEqual(
    (await alice.client.query(reference('community:preference'), {})).enabled,
    false,
  );
  await assert.rejects(
    alice.client.mutation(reference('community:consent'), {
      enabled: true,
      policy: 'unreviewed-policy',
    }),
  );
  assert.deepEqual(
    (
      await new ConvexHttpClient(origin, { logger: false }).query(reference('community:page'), {
        cursor: null,
      })
    ).page,
    [],
  );
  console.log(
    'PASS: community contribution is separate and off by default; unauthorized policy consent fails and public output contains no raw participation.',
  );

  const invite = await alice.client.mutation(reference('social:createFriendInvite'), {});
  assert.deepEqual(await alice.client.query(reference('social:friends'), {}), []);
  await bob.client.mutation(reference('social:acceptFriendInvite'), {
    inviteId: invite.inviteId,
    token: invite.token,
    confirm: true,
  });
  const dave = await guest('Application Dave');
  await dave.client.mutation(reference('social:acceptFriendInvite'), {
    inviteId: invite.inviteId,
    token: invite.token,
    confirm: true,
  });
  await dave.client.mutation(reference('social:acceptFriendInvite'), {
    inviteId: invite.inviteId,
    token: invite.token,
    confirm: true,
  });
  assert.equal((await alice.client.query(reference('social:friends'), {})).length, 2);
  assert.equal((await bob.client.query(reference('social:friends'), {})).length, 1);
  assert.equal((await dave.client.query(reference('social:friends'), {})).length, 1);
  assert.equal((await alice.client.query(reference('social:inbox'), {})).length, 2);
  const directGroup = await alice.client.mutation(reference('groupPrivacy:create'), {
    name: 'Application Alice',
  });
  const directInvite = {
    token: directGroup.token,
    memberToken: directGroup.memberToken,
    invitees: [bob.id],
    ghostExceptionConfirmed: false,
    timeZone: 'Europe/Oslo',
  };
  await alice.client.mutation(reference('groupPrivacy:inviteFriends'), directInvite);
  await alice.client.mutation(reference('groupPrivacy:inviteFriends'), directInvite);
  const groupInvitations = (await bob.client.query(reference('social:inbox'), {})).filter(
    (row) => row.groupInvitation,
  );
  assert.equal(groupInvitations.length, 1);
  assert.ok(!JSON.stringify(groupInvitations).includes(directGroup.token));
  await assert.rejects(
    carol.client.mutation(reference('groupPrivacy:openFriendInvitation'), {
      id: groupInvitations[0].id,
      confirm: true,
    }),
  );
  const directTarget = await bob.client.mutation(reference('groupPrivacy:openFriendInvitation'), {
    id: groupInvitations[0].id,
    confirm: true,
  });
  assert.equal(directTarget.token, directGroup.token);
  const directPreparation = await bob.client.mutation(reference('groupPrivacy:prepareJoin'), {
    token: directTarget.token,
  });
  await groupAction(
    bob.client,
    'member',
    { token: directTarget.token },
    {
      name: 'Application Bob',
      joinToken: directPreparation.joinToken,
    },
  );
  assert.equal(
    (await bob.client.query(reference('social:inbox'), {})).filter((row) => row.groupInvitation)
      .length,
    0,
  );
  assert.equal(
    (
      await alice.client.query(reference('groupPrivacy:snapshot'), {
        token: directGroup.token,
        memberToken: directGroup.memberToken,
      })
    ).metadata.members.length,
    2,
  );
  console.log(
    'PASS: direct group invitations deliver once, reveal no inbox capability, reject other recipients and join through the real authenticated group API.',
  );
  await alice.client.mutation(reference('social:revokeFriendInvite'), {
    inviteId: invite.inviteId,
  });
  await assert.rejects(
    carol.client.mutation(reference('social:acceptFriendInvite'), {
      inviteId: invite.inviteId,
      token: invite.token,
      confirm: true,
    }),
  );
  const registration = { token: 'ExpoPushToken[application_proof_device]', language: 'en' };
  await dave.client.mutation(reference('socialNotifications:enableAll'), registration);
  const preferences = await dave.client.query(reference('socialNotifications:preference'), {});
  assert.deepEqual(preferences.alerts, { invitations: true, reminders: true, checkIns: true });
  assert.equal(preferences.deviceEnabled, true);
  await dave.client.mutation(reference('socialNotifications:save'), {
    alerts: { invitations: true, reminders: false, checkIns: false },
    quiet: preferences.quiet,
  });
  await dave.client.mutation(reference('socialNotifications:disable'), {});
  await dave.client.mutation(reference('socialNotifications:enableAll'), registration);
  const replayed = await dave.client.query(reference('socialNotifications:preference'), {});
  assert.deepEqual(replayed.alerts, { invitations: true, reminders: false, checkIns: false });
  assert.equal(replayed.deviceEnabled, false);
  console.log(
    'PASS: authenticated all-alerts onboarding enables every category and replay preserves later opt-outs.',
  );
  const checkIn = {
    operationId: 'application-live-check-in',
    venueId: 'validation:venue',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    audience: 'friends',
    privacyRevision: 0,
  };
  await alice.client.mutation(reference('social:checkIn'), checkIn);
  assert.equal((await bob.client.query(reference('social:presence'), {})).length, 1);
  await alice.client.mutation(reference('social:setGhost'), {
    mode: 'tonight',
    timeZone: 'Europe/Oslo',
    expectedRevision: 0,
  });
  assert.deepEqual(await bob.client.query(reference('social:presence'), {}), []);
  await alice.client.mutation(reference('social:setGhost'), {
    mode: 'off',
    timeZone: 'Europe/Oslo',
    expectedRevision: 1,
  });
  assert.deepEqual(await bob.client.query(reference('social:presence'), {}), []);
  const history = await alice.client.query(reference('social:history'), {
    paginationOpts: { numItems: 30, cursor: null },
  });
  assert.equal(history.page.length, 1);
  console.log(
    'PASS: application auth/person APIs, reusable, independently accepted and revocable friend links, owner history and Ghost withdrawal use the real application backend.',
  );

  const queuedVisit = {
    ...checkIn,
    operationId: 'application-deletion-fence',
    audience: 'private',
  };
  const beforeRestriction = await alice.client.mutation(reference('social:restrictVisit'), {
    operationId: queuedVisit.operationId,
    remove: true,
  });
  assert.equal(await alice.client.mutation(reference('social:checkIn'), queuedVisit), null);
  assert.deepEqual(
    (
      await alice.client.query(reference('social:reconcileVisits'), {
        operationIds: [queuedVisit.operationId],
      })
    ).page,
    [],
  );
  const privateReplay = {
    ...queuedVisit,
    operationId: 'application-withdrawal-fence',
    audience: 'friends',
  };
  await alice.client.mutation(reference('social:checkInPrivately'), privateReplay);
  const ownReplay = await alice.client.query(reference('social:reconcileVisits'), {
    operationIds: [privateReplay.operationId],
  });
  assert.equal(ownReplay.page[0].audience, 'private');
  assert.ok(ownReplay.revision > beforeRestriction.revision);
  assert.deepEqual(
    (
      await bob.client.query(reference('social:reconcileVisits'), {
        operationIds: [privateReplay.operationId],
      })
    ).page,
    [],
  );
  console.log(
    'PASS: real visit APIs fence late creation by operation ID, force private replay atomically and reconcile only the authenticated owner with monotonic history revisions.',
  );
  const departure = {
    ...queuedVisit,
    operationId: 'application-departure-fence',
    privacyRevision: 2,
  };
  await alice.client.mutation(reference('social:finishVisit'), {
    operationId: departure.operationId,
  });
  await alice.client.mutation(reference('social:checkIn'), departure);
  const finished = await alice.client.query(reference('social:reconcileVisits'), {
    operationIds: [departure.operationId],
  });
  assert.ok(finished.page[0].endedAt);
  assert.equal(finished.page[0].audience, 'private');
  console.log(
    'PASS: a real operation-scoped departure fences an in-flight arrival without restoring presence.',
  );
  const cancelledIntent = {
    operationId: 'application-cancelled-intent',
    kind: 'available',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 2,
    ghostExceptionConfirmed: false,
  };
  await alice.client.mutation(reference('social:finishIntent'), {
    operationId: cancelledIntent.operationId,
  });
  await alice.client.mutation(reference('social:setIntent'), cancelledIntent);
  assert.equal(await alice.client.query(reference('social:intent'), {}), null);
  const newerIntent = { ...cancelledIntent, operationId: 'application-newer-intent' };
  await alice.client.mutation(reference('social:setIntent'), newerIntent);
  await alice.client.mutation(reference('social:finishIntent'), {
    operationId: cancelledIntent.operationId,
  });
  assert.equal(
    (await alice.client.query(reference('social:intent'), {})).operationId,
    newerIntent.operationId,
  );
  await alice.client.mutation(reference('social:finishIntent'), {
    operationId: newerIntent.operationId,
  });
  console.log(
    'PASS: real status cancellation fences late publication and preserves a newer device status.',
  );

  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const fields = {
    title: 'Application Friday plan',
    note: 'Synthetic application validation',
    when: { kind: 'date', date, timeZone: 'Europe/Oslo' },
  };
  const eventId = await alice.client.mutation(reference('events:create'), {
    operationId: 'application-event',
    ...fields,
    invitees: [bob.id],
    ghostExceptionConfirmed: false,
  });
  await assert.rejects(carol.client.query(reference('events:read'), { id: eventId }));
  await alice.client.mutation(reference('events:edit'), {
    id: eventId,
    expectedRevision: 1,
    ...fields,
    state: 'confirmed',
    ghostExceptionConfirmed: false,
  });
  const reviewedEvent = await bob.client.query(reference('events:read'), { id: eventId });
  await bob.client.mutation(reference('events:respond'), {
    expectedScheduleRevision: reviewedEvent.scheduleRevision,
    expectedAudienceRevision: reviewedEvent.audienceRevision,
    id: eventId,
    response: 'in',
    shareResponse: true,
    ghostExceptionConfirmed: false,
  });
  const event = await alice.client.query(reference('events:read'), { id: eventId });
  const later = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
  await alice.client.mutation(reference('events:edit'), {
    id: eventId,
    expectedRevision: event.revision,
    ...fields,
    when: { ...fields.when, date: later },
    state: 'confirmed',
    ghostExceptionConfirmed: false,
  });
  assert.equal(
    (await bob.client.query(reference('events:read'), { id: eventId })).needsReconfirmation,
    true,
  );
  const external = await alice.client.mutation(reference('events:createInvite'), {
    id: eventId,
    ghostExceptionConfirmed: false,
  });
  await carol.client.mutation(reference('events:claimInvite'), {
    inviteId: external.inviteId,
    token: external.token,
    confirm: true,
  });
  const carolEvent = await carol.client.query(reference('events:read'), { id: eventId });
  assert.equal(carolEvent.ownResponse, 'none');
  assert.ok(!carolEvent.responses.some((row) => row.personId === bob.id));
  assert.deepEqual(await carol.client.query(reference('social:friends'), {}), []);
  await alice.client.mutation(reference('events:removeMember'), {
    id: eventId,
    personId: carol.id,
  });
  await assert.rejects(carol.client.query(reference('events:read'), { id: eventId }));
  assert.ok(
    !(await carol.client.query(reference('social:inbox'), {})).some(
      (row) => row.eventId === eventId,
    ),
  );
  console.log(
    'PASS: application event APIs enforce private audiences, RSVP ownership, reconfirmation, scoped browser claims and withdrawal from the inbox.',
  );

  const report = {
    operationId: 'application-person-report',
    targetId: alice.id,
    reason: 'other',
    details: 'Synthetic validation report',
  };
  const reportId = await bob.client.mutation(reference('socialSafety:report'), report);
  assert.equal(await bob.client.mutation(reference('socialSafety:report'), report), reportId);
  const receipts = await bob.client.query(reference('socialSafety:reports'), {});
  assert.equal(receipts.length, 1);
  assert.deepEqual(Object.keys(receipts[0]).sort(), ['createdAt', 'id', 'status']);
  assert.deepEqual(await alice.client.query(reference('socialSafety:reports'), {}), []);
  await assert.rejects(
    carol.client.mutation(reference('socialSafety:report'), {
      ...report,
      operationId: 'application-unknown-report',
      targetId: bob.id,
    }),
  );
  await assert.rejects(bob.client.query(reference('socialSafety:pending'), {}));
  await assert.rejects(
    bob.client.mutation(reference('socialSafety:resolve'), {
      reportId,
      resolution: 'suspend-sharing',
    }),
  );
  await bob.client.mutation(reference('social:setBlock'), {
    otherId: alice.id,
    blocked: true,
    label: 'Application Alice',
  });
  await alice.client.mutation(reference('people:setName'), { displayName: 'Changed after block' });
  const blocks = await bob.client.query(reference('socialSafety:blocks'), {
    paginationOpts: { numItems: 30, cursor: null },
  });
  assert.equal(blocks.page[0].label, 'Application Alice');
  assert.deepEqual(await bob.client.query(reference('social:friends'), {}), []);
  await bob.client.mutation(reference('social:setBlock'), { otherId: alice.id, blocked: false });
  assert.deepEqual(await bob.client.query(reference('social:friends'), {}), []);
  console.log(
    'PASS: real safety APIs keep reports private and idempotent, reject public moderation authority, retain the original block label and never restore friendship on unblock.',
  );

  // Synthetic client configuration validates our state/PKCE plumbing only.
  // No request is made to Google and no provider authorization is claimed.
  const consent = await alice.client.action(reference('calendarAuth:begin'), {
    returnTo: 'web',
    timeZone: 'Europe/Oslo',
  });
  const url = new URL(consent.url);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(
    url.searchParams.get('scope'),
    'https://www.googleapis.com/auth/calendar.app.created',
  );
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(url.searchParams.get('code_challenge'));
  const state = url.searchParams.get('state');
  const forged = await fetch(
    `${origin}/convex-http/api/calendar/google/callback?state=${'A'.repeat(43)}&code=forged`,
    { redirect: 'manual' },
  );
  assert.equal(forged.status, 400);
  const callback = `${origin}/convex-http/api/calendar/google/callback?state=${encodeURIComponent(state)}&error=access_denied`;
  const cancelled = await fetch(callback, { redirect: 'manual' });
  assert.equal(cancelled.status, 303);
  assert.equal(cancelled.headers.get('location'), `${webOrigin}/calendar`);
  assert.equal(cancelled.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(
    (await alice.client.query(reference('calendarConsent:status'), {})).setup.failure,
    'cancelled',
  );
  assert.equal((await fetch(callback, { redirect: 'manual' })).status, 400);
  await assert.rejects(
    alice.client.mutation(reference('calendarConsent:install'), {
      id: consent.consentId,
      credential: 'forged',
    }),
  );
  const userCancelled = await alice.client.action(reference('calendarAuth:begin'), {
    returnTo: 'web',
    timeZone: 'Europe/Oslo',
  });
  await alice.client.action(reference('calendarAuth:cancel'), {
    consentId: userCancelled.consentId,
  });
  assert.equal(
    (await alice.client.query(reference('calendarConsent:status'), {})).setup.failure,
    'cancelled',
  );
  const revoked = await bob.client.action(reference('calendarAuth:begin'), {
    returnTo: 'web',
    timeZone: 'Europe/Oslo',
  });
  await bob.device.request('/sign-out', {});
  const revokedState = new URL(revoked.url).searchParams.get('state');
  // A signed-out source is rejected before the fake code could reach Google.
  const afterSignOut = await fetch(
    `${origin}/convex-http/api/calendar/google/callback?state=${encodeURIComponent(revokedState)}&code=never-exchange-this`,
    { redirect: 'manual' },
  );
  assert.equal(afterSignOut.status, 303);
  await assert.rejects(bob.client.query(reference('people:me'), {}));
  assert.deepEqual(
    (await alice.client.query(reference('calendarConsent:status'), {})).connections,
    [],
  );
  assert.equal(
    (await alice.client.query(reference('calendarConsent:status'), {})).appleAvailable,
    false,
  );
  console.log(
    'PASS: application calendar consent emits exact-scope PKCE, rejects forged/replayed state and a revoked initiating session, and keeps Apple disabled. This is not a live Google grant.',
  );
  const groupOwner = await guest('Group Owner'),
    groupPeer = await guest('Group Peer');
  const group = await groupOwner.client.mutation(reference('groupPrivacy:create'), {
    name: 'Same name',
  });
  const peer = await groupAction(
    groupPeer.client,
    'member',
    { token: group.token },
    {
      name: 'Same name',
    },
  );
  const ownCredentials = { token: group.token, memberToken: group.memberToken };
  const peerCredentials = { token: group.token, memberToken: peer.memberToken };
  const eveningEvent = await groupOwner.client.mutation(reference('events:create'), {
    operationId: 'application-evening-link',
    ...fields,
    invitees: [],
    ghostExceptionConfirmed: false,
  });
  await groupOwner.client.mutation(reference('events:edit'), {
    id: eveningEvent,
    expectedRevision: 1,
    ...fields,
    state: 'confirmed',
    ghostExceptionConfirmed: false,
  });
  const linkEvening = {
    id: eveningEvent,
    ...ownCredentials,
    expectedRevision: 2,
    expectedAudience: [group.memberId, peer.memberId],
  };
  await assert.rejects(groupPeer.client.mutation(reference('events:linkEvening'), linkEvening));
  await groupOwner.client.mutation(reference('events:linkEvening'), linkEvening);
  await groupOwner.client.mutation(reference('events:linkEvening'), linkEvening);
  const linked = await groupOwner.client.query(reference('events:read'), { id: eveningEvent });
  assert.equal(linked.eveningKey, group.snapshot.metadata.notificationGroupId);
  assert.equal(linked.revision, 2);
  assert.deepEqual(await groupOwner.client.query(reference('social:presence'), {}), []);
  assert.deepEqual(
    (
      await groupOwner.client.query(reference('social:history'), {
        paginationOpts: { numItems: 30, cursor: null },
      })
    ).page,
    [],
  );
  console.log(
    'PASS: real event conversion proves group ownership, links idempotently and creates no RSVP or attendance.',
  );
  await groupOwner.client.mutation(reference('groupPrivacy:adopt'), {
    memberships: [ownCredentials],
  });
  await groupPeer.client.mutation(reference('groupPrivacy:adopt'), {
    memberships: [peerCredentials],
  });
  const groupChoice = await groupOwner.client.query(reference('social:groupChoice'), {
    groupKey: group.snapshot.metadata.notificationGroupId,
  });
  const groupVisit = {
    operationId: 'application-group-only-visit',
    venueId: 'validation:venue',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    audience: 'group',
    groupLinkId: groupChoice.linkId,
    groupAudience: groupChoice.members.map((member) => member.id),
  };
  await assert.rejects(groupPeer.client.mutation(reference('social:checkIn'), groupVisit));
  const groupVisitId = await groupOwner.client.mutation(reference('social:checkIn'), groupVisit);
  assert.equal(
    await groupOwner.client.mutation(reference('social:checkIn'), groupVisit),
    groupVisitId,
  );
  assert.equal(
    (
      await groupOwner.client.query(reference('social:reconcileVisits'), {
        operationIds: [groupVisit.operationId],
      })
    ).page[0].audience,
    'group',
  );
  assert.deepEqual(await groupPeer.client.query(reference('social:presence'), {}), []);
  console.log(
    'PASS: actual group-only check-in proves membership, keeps one personal visit and does not publish to friends.',
  );
  await assert.rejects(
    groupPeer.client.mutation(reference('groupPrivacy:adopt'), { memberships: [ownCredentials] }),
  );
  await groupOwner.client.mutation(reference('groupPrivacy:perform'), {
    ...ownCredentials,
    method: 'presence',
    input: { scope: 'member', venueId: 'validation:venue' },
    privacyRevision: 0,
    timeZone: 'Europe/Oslo',
  });
  const peerSnapshot = () =>
    groupPeer.client.query(reference('groupPrivacy:snapshot'), peerCredentials);
  const ownerActivity = async () =>
    (await peerSnapshot()).metadata.members.find((m) => m.id === group.memberId);
  assert.equal((await ownerActivity()).checkedInVenueId, 'validation:venue');
  await groupOwner.client.mutation(reference('social:setGhost'), {
    mode: 'indefinite',
    timeZone: 'Europe/Oslo',
    expectedRevision: 0,
  });
  assert.equal((await ownerActivity()).checkedInVenueId, undefined);
  await assert.rejects(
    groupAction(groupOwner.client, 'presence', ownCredentials, {
      scope: 'member',
      venueId: 'validation:venue',
    }),
  );
  const recipients = await groupOwner.client.query(
    reference('groupPrivacy:audience'),
    ownCredentials,
  );
  await assert.rejects(
    groupOwner.client.mutation(reference('groupPrivacy:perform'), {
      ...ownCredentials,
      method: 'presence',
      input: { scope: 'member', venueId: 'validation:venue' },
      privacyRevision: 1,
      exceptionConfirmed: true,
      expectedAudience: [],
      timeZone: 'Europe/Oslo',
    }),
  );
  await groupOwner.client.mutation(reference('groupPrivacy:perform'), {
    ...ownCredentials,
    method: 'presence',
    input: { scope: 'member', venueId: 'validation:venue' },
    privacyRevision: 1,
    exceptionConfirmed: true,
    expectedAudience: recipients.members.map((m) => m.id),
    timeZone: 'Europe/Oslo',
  });
  assert.equal((await ownerActivity()).checkedInVenueId, 'validation:venue');
  await groupOwner.client.mutation(reference('social:setBlock'), {
    otherId: groupPeer.id,
    blocked: true,
  });
  assert.equal(
    (await peerSnapshot()).metadata.members.some((m) => m.id === group.memberId),
    false,
  );
  await groupOwner.client.mutation(reference('social:setBlock'), {
    otherId: groupPeer.id,
    blocked: false,
  });
  assert.equal((await ownerActivity()).checkedInVenueId, undefined);
  console.log(
    'PASS: real group APIs prove membership ownership, apply Ghost to legacy capabilities, require exact current audience approval and prevent block/unblock backfill.',
  );
  const erasing = await guest('Erase application guest');
  await erasing.client.mutation(reference('social:checkIn'), {
    ...checkIn,
    operationId: 'deletion-owned-visit',
    audience: 'private',
  });
  const beforeErase = await erasing.client.query(reference('personalData:page'), {
    section: 'visits',
    paginationOpts: { numItems: 50, cursor: null },
  });
  assert.equal(beforeErase.page.length, 1);
  assert.equal(beforeErase.page[0].venueId, 'validation:venue');
  const requestInput = {
    operationId: 'application-data-access-request',
    kind: 'access',
    message: 'Synthetic authenticated data request',
  };
  const supportTicket = await erasing.client.mutation(
    reference('personalData:request'),
    requestInput,
  );
  assert.equal(
    await erasing.client.mutation(reference('personalData:request'), requestInput),
    supportTicket,
  );
  assert.equal((await erasing.client.query(reference('personalData:requests'), {})).length, 1);
  assert.deepEqual(await groupPeer.client.query(reference('personalData:requests'), {}), []);
  await assert.rejects(
    groupPeer.client.mutation(reference('personalData:resolveRequest'), {
      id: supportTicket,
      response: 'forged',
    }),
  );
  const ownGroup = await erasing.client.mutation(reference('groupPrivacy:create'), {
    name: 'Erasing guest',
  });
  await erasing.client.mutation(reference('groupPrivacy:adopt'), {
    memberships: [{ token: ownGroup.token, memberToken: ownGroup.memberToken }],
  });
  const deletion = await erasing.client.mutation(reference('personalDeletion:begin'), {
    operationId: 'application-delete-operation',
    confirm: true,
  });
  await assert.rejects(erasing.client.query(reference('people:me'), {}));
  await assert.rejects(
    erasing.client.mutation(reference('social:checkIn'), {
      ...checkIn,
      operationId: 'late-after-delete',
      audience: 'private',
    }),
  );
  await assert.rejects(
    erasing.client.query(reference('groupPrivacy:snapshot'), {
      token: ownGroup.token,
      memberToken: ownGroup.memberToken,
    }),
  );
  const receiptClient = new ConvexHttpClient(origin, { logger: false });
  let deletionProgress;
  // Cleanup advances one bounded collection at a time through the scheduler.
  // Allow the full workflow to finish on shared development hosts.
  const deadline = Date.now() + 60000;
  do {
    deletionProgress = await receiptClient.query(reference('personalDeletion:status'), deletion);
    if (deletionProgress.state === 'complete' || deletionProgress.state === 'blocked') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.equal(deletionProgress.state, 'complete', JSON.stringify(deletionProgress));
  assert.equal((await erasing.device.request('/get-session')).value, null);
  assert.equal((await groupPeer.client.query(reference('people:me'), {})).id, groupPeer.id);
  await assert.rejects(
    receiptClient.query(reference('personalDeletion:status'), { receipt: 'x'.repeat(43) }),
  );
  console.log(
    'PASS: actual guest export is ownership-scoped and durable deletion disables late writes/capabilities, erases its group, revokes the real session, preserves another person and reports completion through a minimal receipt.',
  );
}
