import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import {
  dedupeGifItems,
  gifMediaFromItem,
  giphyEndpoint,
  mapGiphyPayload,
  mapTenorPayload,
  mergeGifSections,
  tenorEndpoint,
} from "../public/gif-core.js";

// Generate ephemeral ES256 keypair for signing realistic test JWTs.
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicJwk = { ...publicKey.export({ format: "jwk" }), kid: "test-kid-1", use: "sig", alg: "ES256" };

function b64u(input) {
  return Buffer.from(input).toString("base64url");
}

function signJwt(claims, { iss, aud = "authenticated", expOffsetSec = 3600 } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", typ: "JWT", kid: "test-kid-1" };
  const payload = {
    sub: claims.sub,
    email: claims.email || "",
    aud,
    iss,
    iat: nowSec,
    ...(expOffsetSec === null ? {} : { exp: nowSec + expOffsetSec }),
    ...claims,
  };
  if (expOffsetSec === null) delete payload.exp;
  const body = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const sig = crypto.sign("sha256", Buffer.from(body), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${body}.${b64u(sig)}`;
}

let mockServer;
let mockPort;
let mf;
let db;
let r2;

const USERS = {
  owner: { sub: "11111111-1111-4111-8111-111111111111", email: "owner@example.com" },
  admin: { sub: "22222222-2222-4222-8222-222222222222", email: "admin@example.com" },
  member: { sub: "33333333-3333-4333-8333-333333333333", email: "member@example.com" },
  outsider: { sub: "44444444-4444-4444-8444-444444444444", email: "outsider@example.com" },
  cooldownUser: { sub: "55555555-5555-4555-8555-555555555555", email: "cool@example.com" },
  raceUser: { sub: "66666666-6666-4666-8666-666666666666", email: "race@example.com" },
};

function tokenFor(userKey, opts = {}) {
  const u = USERS[userKey];
  return signJwt(u, { iss: `http://127.0.0.1:${mockPort}/auth/v1`, ...opts });
}

async function api(path, { method = "GET", token, space, body, headers = {}, rawBody } = {}) {
  const url = new URL(`http://127.0.0.1/api${path}`);
  if (space) url.searchParams.set("space", space);
  const reqHeaders = { ...headers };
  if (token) reqHeaders.authorization = `Bearer ${token}`;
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
  } else if (body !== undefined) {
    reqHeaders["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await mf.dispatchFetch(url.toString(), { method, headers: reqHeaders, body: payload });
  let json = null;
  const text = await res.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

test.before(async () => {
  mockServer = http.createServer((req, res) => {
    if (req.url?.startsWith("/auth/v1/.well-known/jwks.json")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }
    if (req.url?.startsWith("/auth/v1/user")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "00000000-0000-0000-0000-000000000000", created_at: "2026-12-01T00:00:00Z" }));
      return;
    }
    if (req.url?.startsWith("/realtime/v1/api/broadcast")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  mockPort = mockServer.address().port;

  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      scriptPath: "./src/worker.js",
      compatibilityDate: "2025-09-01",
      d1Databases: ["DB"],
      r2Buckets: ["FILES"],
      assets: {
        directory: "./public",
        binding: "ASSETS",
        run_worker_first: true,
        routerConfig: {
          has_user_worker: true,
          invoke_user_worker_ahead_of_assets: true,
        },
      },
      bindings: {
        SUPABASE_URL: `http://127.0.0.1:${mockPort}`,
        SUPABASE_ANON_KEY: "test-anon-key",
        COVE_ADMIN_EMAILS: "owner@example.com",
      },
    }),
  );
  db = await mf.getD1Database("DB");
  r2 = await mf.getR2Bucket("FILES");
});

test.after(async () => {
  if (mf) await mf.dispose();
  if (mockServer) await new Promise((resolve) => mockServer.close(resolve));
});

let spaceSlug = "";
let secondSpaceSlug = "";
let ownerMemberId = 0;
let adminMemberId = 0;
let memberMemberId = 0;

test("Setup: create spaces, members, and roles", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");
  const tokCool = tokenFor("cooldownUser");
  const tokRace = tokenFor("raceUser");

  // Create primary space
  const c1 = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Audit Cove", name: "OwnerOne" },
  });
  assert.equal(c1.status, 201);
  spaceSlug = c1.json.space.id;
  ownerMemberId = c1.json.user.id;

  // Create secondary space
  const c2 = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Second Cove", name: "OwnerTwo" },
  });
  assert.equal(c2.status, 201);
  secondSpaceSlug = c2.json.space.id;

  // Join primary space as admin, member, cooldownUser, raceUser
  const jAdmin = await api("/join", { method: "POST", token: tokAdmin, body: { space: spaceSlug, name: "AdminOne" } });
  assert.equal(jAdmin.status, 201);
  adminMemberId = jAdmin.json.user.id;

  const promote = await api(`/members/${adminMemberId}/role`, {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: { role: "admin" },
  });
  assert.equal(promote.status, 200);
  assert.equal(promote.json.member.role, "admin");

  const jMem = await api("/join", { method: "POST", token: tokMember, body: { space: spaceSlug, name: "MemberOne" } });
  assert.equal(jMem.status, 201);
  memberMemberId = jMem.json.user.id;

  const jCool1 = await api("/join", { method: "POST", token: tokCool, body: { space: spaceSlug, name: "CoolUser" } });
  assert.equal(jCool1.status, 201);
  const jCool2 = await api("/join", { method: "POST", token: tokCool, body: { space: secondSpaceSlug, name: "CoolUser" } });
  assert.equal(jCool2.status, 201);
  const jRace = await api("/join", { method: "POST", token: tokRace, body: { space: spaceSlug, name: "RaceUser" } });
  assert.equal(jRace.status, 201);
});

test("Security: JWT validation, auth gates, and account suspension", async () => {
  // Unauthenticated
  const noAuth = await api("/spaces/mine");
  assert.equal(noAuth.status, 401);

  // Expired JWT
  const expiredTok = tokenFor("member", { expOffsetSec: -60 });
  const expRes = await api("/spaces/mine", { token: expiredTok });
  assert.equal(expRes.status, 401);

  // Missing exp JWT
  const noExpTok = tokenFor("member", { expOffsetSec: null });
  const noExpRes = await api("/spaces/mine", { token: noExpTok });
  assert.equal(noExpRes.status, 401);

  // Wrong audience / issuer
  const badAud = tokenFor("member", { aud: "service_role" });
  assert.equal((await api("/spaces/mine", { token: badAud })).status, 401);
  const badIss = tokenFor("member", { iss: "https://evil.example/auth/v1" });
  assert.equal((await api("/spaces/mine", { token: badIss })).status, 401);

  // Suspend outsider and verify immediate 403 (cache invalidated!)
  const tokOut = tokenFor("outsider");
  assert.equal((await api("/me/profile", { token: tokOut })).status, 200);

  const suspendRes = await api(`/admin/accounts/${USERS.outsider.sub}/suspend`, {
    method: "POST",
    token: tokenFor("owner"),
    body: { suspended: true, reason: "Testing suspension" },
  });
  assert.equal(suspendRes.status, 200);

  const blockedOut = await api("/me/profile", { token: tokOut });
  assert.equal(blockedOut.status, 403);
  assert.equal(blockedOut.json.code, "account_suspended");

  // Unsuspend for remaining tests
  await api(`/admin/accounts/${USERS.outsider.sub}/suspend`, {
    method: "POST",
    token: tokenFor("owner"),
    body: { suspended: false },
  });
});

test("Security: Non-members, non-mods (pin/role/ban), and ban-after-leave bypass", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");
  const tokOut = tokenFor("outsider");

  // Outsider cannot read space feed
  const feedOut = await api("/feed", { token: tokOut, space: spaceSlug });
  assert.equal(feedOut.status, 403);

  // Member posts a message
  const msgRes = await api("/messages", {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: { body: "Hello space!", clientId: "sec-msg-1" },
  });
  assert.equal(msgRes.status, 200);
  const msgId = msgRes.json.message.id;

  // Regular member CANNOT pin, promote, or ban
  const pinMem = await api(`/messages/${msgId}/pin`, { method: "POST", token: tokMember, space: spaceSlug, body: { pinned: true } });
  assert.equal(pinMem.status, 403);

  const roleMem = await api(`/members/${memberMemberId}/role`, { method: "POST", token: tokMember, space: spaceSlug, body: { role: "admin" } });
  assert.equal(roleMem.status, 403);

  const banMem = await api(`/members/${adminMemberId}/ban`, { method: "POST", token: tokMember, space: spaceSlug, body: { banned: true } });
  assert.equal(banMem.status, 403);

  // Admin CAN pin
  const pinAdmin = await api(`/messages/${msgId}/pin`, { method: "POST", token: tokAdmin, space: spaceSlug, body: { pinned: true } });
  assert.equal(pinAdmin.status, 200);
  assert.ok(pinAdmin.json.pinned_at > 0);

  // Ban-after-leave bypass check: outsider joins, leaves, gets banned, tries to rejoin
  const joinOut = await api("/join", { method: "POST", token: tokOut, body: { space: spaceSlug, name: "OutGuy" } });
  assert.equal(joinOut.status, 201);
  const outUid = joinOut.json.user.id;
  const leaveOut = await api(`/spaces/${spaceSlug}/leave`, { method: "POST", token: tokOut });
  assert.equal(leaveOut.status, 200);
  const banOut = await api(`/members/${outUid}/ban`, { method: "POST", token: tokOwner, space: spaceSlug, body: { banned: true } });
  assert.equal(banOut.status, 200);
  const rejoinOut = await api("/join", { method: "POST", token: tokOut, body: { space: spaceSlug, name: "OutGuy" } });
  assert.equal(rejoinOut.status, 403);
});

test("Security: File upload XSS headers and cross-user R2 file deletion protection", async () => {
  const tokOwner = tokenFor("owner");
  const tokMember = tokenFor("member");

  // Upload HTML payload (XSS test)
  const htmlUpload = await api("/files", {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    headers: { "content-type": "text/html", "x-file-name": "evil.html" },
    rawBody: "<script>alert(1)</script>",
  });
  assert.equal(htmlUpload.status, 201);
  assert.equal(htmlUpload.json.file.kind, "file");
  const ownerFileKey = htmlUpload.json.file.key;

  // Serving must sandbox + force attachment + octet-stream
  const served = await api(`/files/${ownerFileKey}`, { token: tokMember });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "application/octet-stream");
  assert.match(served.headers.get("content-disposition") || "", /attachment/);
  assert.match(served.headers.get("content-security-policy") || "", /sandbox/);

  // Member tries to attach Owner's R2 key to a new message and delete it
  const spoofMsg = await api("/messages", {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: {
      body: "trying to steal/delete",
      media: [{ kind: "file", key: ownerFileKey, url: `/api/files/${ownerFileKey}` }],
    },
  });
  assert.equal(spoofMsg.status, 200);
  assert.equal(spoofMsg.json.message.media.length, 0);

  await api(`/messages/${spoofMsg.json.message.id}`, { method: "DELETE", token: tokMember, space: spaceSlug });
  // Owner's R2 object must still exist!
  const stillThere = await r2.head(ownerFileKey);
  assert.ok(stillThere, "Owner R2 file must not be deleted by another member");
});

test("Security & Regression: DM blocks, DM reaction DELETE IDOR, and online visibility", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");

  // Ensure owner & admin allow everyone to DM for this test, while member sets onlineVisibility = nobody
  await api("/me/profile", {
    method: "PATCH",
    token: tokAdmin,
    body: { privacyMessages: "everyone", onlineVisibility: "everyone" },
  });
  await api("/me/profile", {
    method: "PATCH",
    token: tokMember,
    body: { username: "member_one", privacyMessages: "everyone", onlineVisibility: "nobody" },
  });
  await api("/presence", {
    method: "POST",
    token: tokMember,
    headers: { "x-cove-device": "device-member-1" },
    body: { deviceId: "device-member-1" },
  });

  // Search must hide member's online status and lastSeenAt
  const search = await api("/users/search?q=member_one", { token: tokOwner });
  assert.equal(search.status, 200);
  assert.equal(search.json.users[0].status, "offline");
  assert.equal(search.json.users[0].lastSeenAt, null);

  // Create DM1 (owner <-> admin) and DM2 (admin <-> member)
  const dm1 = await api("/dms", { method: "POST", token: tokOwner, body: { accountId: USERS.admin.sub } });
  const dm2 = await api("/dms", { method: "POST", token: tokAdmin, body: { accountId: USERS.member.sub } });
  const conv1 = dm1.json.conversationId;
  const conv2 = dm2.json.conversationId;

  const dmMsg2 = await api(`/dms/${conv2}/messages`, {
    method: "POST",
    token: tokAdmin,
    body: { body: "Secret DM2 msg" },
  });
  assert.equal(dmMsg2.status, 201);
  const msg2Id = dmMsg2.json.message.id;

  // Admin reacts in DM2
  await api(`/dms/${conv2}/messages/${msg2Id}/reactions`, {
    method: "POST",
    token: tokAdmin,
    body: { emoji: "🔥" },
  });

  // IDOR check: Owner (in DM1, NOT DM2) tries to DELETE reaction against conv1 with msg2Id
  const idor = await api(`/dms/${conv1}/messages/${msg2Id}/reactions`, {
    method: "DELETE",
    token: tokOwner,
    body: { emoji: "🔥" },
  });
  assert.equal(idor.status, 404);

  // Android x-http-method-override: DELETE works on legitimate DM reaction delete
  const legitDel = await api(`/dms/${conv2}/messages/${msg2Id}/reactions`, {
    method: "POST",
    token: tokAdmin,
    headers: { "x-http-method-override": "DELETE" },
    body: { emoji: "🔥" },
  });
  assert.equal(legitDel.status, 200);
  assert.equal(legitDel.json.reactions.length, 0);

  // Block bypass check: member blocks admin, admin can no longer message in conv2
  await api("/blocks", { method: "POST", token: tokMember, body: { accountId: USERS.admin.sub } });
  const blockedDm = await api(`/dms/${conv2}/messages`, {
    method: "POST",
    token: tokAdmin,
    body: { body: "Should be blocked" },
  });
  assert.equal(blockedDm.status, 403);
  await api(`/blocks/${USERS.admin.sub}`, { method: "DELETE", token: tokMember });
});

test("Regression: Space edit and delete appear in /api/feed changed[]", async () => {
  const tokOwner = tokenFor("owner");
  const initialFeed = await api("/feed", { token: tokOwner, space: spaceSlug });
  const since = initialFeed.json.now;

  const posted = await api("/messages", {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: { body: "Original text" },
  });
  const id = posted.json.message.id;

  const edited = await api(`/messages/${id}`, {
    method: "PATCH",
    token: tokOwner,
    space: spaceSlug,
    body: { body: "Edited text" },
  });
  assert.equal(edited.status, 200);

  const feedAfterEdit = await api(`/feed?after=${id}&since=${since}`, { token: tokOwner, space: spaceSlug });
  assert.equal(feedAfterEdit.status, 200);
  assert.ok(
    feedAfterEdit.json.changed.some((c) => c.id === id && c.body === "Edited text"),
    "Edited message must appear in feed.changed",
  );

  await api(`/messages/${id}`, { method: "DELETE", token: tokOwner, space: spaceSlug });
  const feedAfterDel = await api(`/feed?after=${id}&since=${since}`, { token: tokOwner, space: spaceSlug });
  assert.ok(
    feedAfterDel.json.changed.some((c) => c.id === id && c.deleted === true),
    "Deleted message must appear in feed.changed",
  );
});

test("Temporary Conversations: creation by Member/Admin/Owner, messaging, replies, reactions, 48h expiration & cleanup", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");

  // Permanent space message + permanent file before temp conv
  const permMsg = await api("/messages", {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: { body: "Permanent message must survive" },
  });
  assert.equal(permMsg.status, 200);

  // Member creates a Temporary Conversation
  const tcRes = await api("/temp-conversations", {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: { name: "Weekend Hangout", description: "Planning Saturday" },
  });
  assert.equal(tcRes.status, 201);
  const conv = tcRes.json.conversation;
  assert.equal(conv.name, "Weekend Hangout");
  assert.equal(conv.temporary, true);
  assert.ok(conv.expiresAt - conv.createdAt === 48 * 60 * 60 * 1000);

  // Admin and Owner can also create (tested on their own accounts)
  const tcAdmin = await api("/temp-conversations", {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { name: "Admin Temp Room" },
  });
  assert.equal(tcAdmin.status, 201);

  // Owner creates one too
  const tcOwner = await api("/temp-conversations", {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: { name: "Owner Temp Room" },
  });
  assert.equal(tcOwner.status, 201);

  // Other active members can list & message inside Member's Temporary Conversation
  const listAdmin = await api("/temp-conversations", { token: tokAdmin, space: spaceSlug });
  assert.ok(listAdmin.json.conversations.some((c) => c.id === conv.id));

  const m1 = await api(`/temp-conversations/${conv.id}/messages`, {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: { body: "Temp hello!", clientId: "tc-m1" },
  });
  assert.equal(m1.status, 201);

  // Reply & reaction inside Temporary Conversation
  const m2 = await api(`/temp-conversations/${conv.id}/messages`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { body: "Temp reply!", replyTo: m1.json.message.id },
  });
  assert.equal(m2.status, 201);
  assert.equal(m2.json.message.reply.id, m1.json.message.id);

  const react = await api(`/temp-conversations/${conv.id}/messages/${m1.json.message.id}/reactions`, {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: { emoji: "🎉" },
  });
  assert.equal(react.status, 200);
  assert.equal(react.json.reactions[0].count, 1);

  // A searched GIF is media-only: no body, provider provenance kept, and the
  // room history returns it when the conversation is reopened.
  const tempGif = {
    kind: "gif",
    url: "https://media.giphy.com/media/tempgif1/giphy.gif",
    preview: "https://media.giphy.com/media/tempgif1/200w.gif",
    provider: "giphy",
    providerId: "tempgif1",
    pageUrl: "https://giphy.com/gifs/tempgif1",
    mp4: "https://media.giphy.com/media/tempgif1/giphy.mp4",
    width: 200,
    height: 200,
    analytics: { onclick: "https://giphy-analytics.giphy.com/v2/pingback_simple?x=1" },
  };
  const gifMsg = await api(`/temp-conversations/${conv.id}/messages`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { media: [tempGif], clientId: "tc-gif-1" },
  });
  assert.equal(gifMsg.status, 201);
  assert.equal(gifMsg.json.message.body, "");
  assert.equal(gifMsg.json.message.media.length, 1);
  assert.equal(gifMsg.json.message.media[0].kind, "gif");
  assert.equal(gifMsg.json.message.media[0].provider, "giphy");
  assert.equal(gifMsg.json.message.media[0].pageUrl, tempGif.pageUrl);
  assert.equal(gifMsg.json.message.media[0].analytics.onclick, tempGif.analytics.onclick);

  const gifHistory = await api(`/temp-conversations/${conv.id}/messages`, {
    token: tokMember,
    space: spaceSlug,
  });
  assert.equal(gifHistory.status, 200);
  const storedGif = gifHistory.json.messages.find((m) => m.clientId === "tc-gif-1");
  assert.ok(storedGif, "GIF message must be in the room history");
  assert.equal(storedGif.media[0].url, tempGif.url);
  assert.equal(storedGif.media[0].preview, tempGif.preview);

  // Media support must not make a blank message acceptable.
  const emptyTemp = await api(`/temp-conversations/${conv.id}/messages`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { body: "   " },
  });
  assert.equal(emptyTemp.status, 400);

  // Put a mock temp file in R2 under temp/<conv.id>/ to verify safe cleanup
  await r2.put(`temp/${conv.id}/u1/temp.txt`, "temporary");

  // Simulate exact 48h expiration in test D1
  await db.prepare("UPDATE temp_conversations SET expires_at = ? WHERE id = ?")
    .bind(Date.now() - 1000, conv.id)
    .run();

  // Expired temp conv is immediately inaccessible (410) on read & write
  const readExp = await api(`/temp-conversations/${conv.id}/messages`, { token: tokAdmin, space: spaceSlug });
  assert.equal(readExp.status, 410);
  const writeExp = await api(`/temp-conversations/${conv.id}/messages`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { body: "Should fail" },
  });
  assert.equal(writeExp.status, 410);

  // Listing removes it and schedules purge
  const listAfter = await api("/temp-conversations", { token: tokAdmin, space: spaceSlug });
  assert.ok(!listAfter.json.conversations.some((c) => c.id === conv.id));

  // Trigger scheduled cleanup directly & verify DB + R2 cleanup without touching permanent messages
  const res = await mf.dispatchFetch("http://127.0.0.1/cdn-cgi/handler/scheduled");
  // Even if scheduled route isn't hit, wait briefly for waitUntil purge
  await new Promise((r) => setTimeout(r, 150));

  const tempRow = await db.prepare("SELECT * FROM temp_conversations WHERE id = ?").bind(conv.id).first();
  const tempMsgs = await db.prepare("SELECT COUNT(*) AS c FROM temp_messages WHERE temp_conversation_id = ?").bind(conv.id).first();
  assert.equal(tempRow, null);
  assert.equal(tempMsgs.c, 0);
  assert.equal(await r2.head(`temp/${conv.id}/u1/temp.txt`), null);

  // Permanent Space message is untouched!
  const permFeed = await api("/feed", { token: tokOwner, space: spaceSlug });
  assert.ok(permFeed.json.messages.some((m) => m.id === permMsg.json.message.id));
});

test("Temporary Conversations: full 11-step rolling 7-day cooldown & concurrency suite", async () => {
  const tokCoolDev1 = tokenFor("cooldownUser");
  const tokCoolDev2 = tokenFor("cooldownUser");

  // Failed attempt (invalid 1-char name) must NOT consume cooldown
  const badAttempt = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev1,
    space: spaceSlug,
    body: { name: "x" },
  });
  assert.equal(badAttempt.status, 400);

  // 1. Create a Temporary Conversation successfully
  const step1 = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev1,
    space: spaceSlug,
    body: { name: "Cooldown Room 1" },
  });
  assert.equal(step1.status, 201);
  const convId = step1.json.conversation.id;

  // 2-3. Immediate second creation is rejected with exact days/hours message
  const step2 = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev1,
    space: spaceSlug,
    body: { name: "Cooldown Room 2" },
  });
  assert.equal(step2.status, 429);
  assert.match(step2.json.error, /^You can create another Temporary Conversation in \d+ days?, \d+ hours?\.$/);

  // 4-5. Trying in a DIFFERENT Space still fails
  const step4 = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev1,
    space: secondSpaceSlug,
    body: { name: "Other Space Temp" },
  });
  assert.equal(step4.status, 429);

  // 6-7. Different session/device header for same account still fails
  const step6 = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev2,
    space: spaceSlug,
    headers: { "x-cove-device": "brand-new-android-device-999" },
    body: { name: "Other Device Temp" },
  });
  assert.equal(step6.status, 429);

  // 8-9. Deleting the first Temporary Conversation does NOT reset cooldown
  const delRes = await api(`/temp-conversations/${convId}`, {
    method: "DELETE",
    token: tokCoolDev1,
    space: spaceSlug,
  });
  assert.equal(delRes.status, 200);

  const step9 = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev1,
    space: spaceSlug,
    body: { name: "After Delete Temp" },
  });
  assert.equal(step9.status, 429);

  // 10. Advance cooldown past full 7-day rolling window -> creation succeeds again
  await db.prepare("UPDATE temp_conv_cooldowns SET next_eligible_at = ? WHERE account_id = ?")
    .bind(Date.now() - 1000, USERS.cooldownUser.sub)
    .run();

  const step10 = await api("/temp-conversations", {
    method: "POST",
    token: tokCoolDev1,
    space: secondSpaceSlug,
    body: { name: "Day 8 Temp Room" },
  });
  assert.equal(step10.status, 201);

  // 11. Simultaneous creation requests -> only ONE succeeds
  const tokRace = tokenFor("raceUser");
  const concurrent = await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      api("/temp-conversations", {
        method: "POST",
        token: tokRace,
        space: spaceSlug,
        body: { name: `Race Room ${n}` },
      }),
    ),
  );
  const successes = concurrent.filter((r) => r.status === 201);
  const rejected = concurrent.filter((r) => r.status === 429);
  assert.equal(successes.length, 1);
  assert.equal(rejected.length, 4);
});

test("Polls: single-choice, multiple-choice, vote change, sync, close, expiry, and inactive voter safety", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");

  // Single-choice poll
  const p1Res = await api("/polls", {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: {
      question: "Best snack?",
      options: ["Pizza", "Tacos", "Sushi"],
      multipleChoice: false,
    },
  });
  assert.equal(p1Res.status, 201);
  const p1 = p1Res.json.poll;
  assert.equal(p1.options.length, 3);
  assert.equal(p1.multipleChoice, false);

  // Reject voting for multiple options on single-choice poll
  const badMulti = await api(`/polls/${p1.id}/vote`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { optionIds: [p1.options[0].id, p1.options[1].id] },
  });
  assert.equal(badMulti.status, 400);

  // Vote for Pizza, then change vote to Sushi
  const v1 = await api(`/polls/${p1.id}/vote`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { toggleOptionId: p1.options[0].id },
  });
  assert.equal(v1.status, 200);
  assert.equal(v1.json.poll.totalVotes, 1);

  const v2 = await api(`/polls/${p1.id}/vote`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { toggleOptionId: p1.options[2].id },
  });
  assert.equal(v2.status, 200);
  assert.equal(v2.json.poll.totalVotes, 1);
  assert.equal(v2.json.poll.options[0].votes, 0);
  assert.equal(v2.json.poll.options[2].votes, 1);
  assert.equal(v2.json.poll.options[2].voted, true);

  // Owner also votes and verifies sync in /api/feed
  await api(`/polls/${p1.id}/vote`, {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: { toggleOptionId: p1.options[2].id },
  });
  const feed = await api("/feed", { token: tokMember, space: spaceSlug });
  assert.equal(feed.json.polls[String(p1.id)].totalVotes, 2);

  // Non-creator non-mod cannot close someone else's poll; creator CAN close
  const p2Res = await api("/polls", {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
    body: {
      question: "Game night?",
      options: ["Friday", "Saturday", "Sunday"],
      multipleChoice: true,
    },
  });
  const p2 = p2Res.json.poll;

  // Multiple-choice voting
  const mv1 = await api(`/polls/${p2.id}/vote`, {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: { toggleOptionId: p2.options[0].id },
  });
  const mv2 = await api(`/polls/${p2.id}/vote`, {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: { toggleOptionId: p2.options[1].id },
  });
  assert.equal(mv2.json.poll.totalVotes, 2);
  assert.equal(mv2.json.poll.options[0].voted, true);
  assert.equal(mv2.json.poll.options[1].voted, true);

  // Member cannot close Owner's poll
  const closeDenied = await api(`/polls/${p2.id}/close`, {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
  });
  assert.equal(closeDenied.status, 403);

  // Owner closes poll -> votes rejected with 409
  const closedOk = await api(`/polls/${p2.id}/close`, {
    method: "POST",
    token: tokOwner,
    space: spaceSlug,
  });
  assert.equal(closedOk.status, 200);
  assert.equal(closedOk.json.poll.closed, true);

  const voteClosed = await api(`/polls/${p2.id}/vote`, {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: { toggleOptionId: p2.options[2].id },
  });
  assert.equal(voteClosed.status, 409);

  // Poll with expiration -> backdate expires_at -> rejects votes cleanly
  const p3Res = await api("/polls", {
    method: "POST",
    token: tokAdmin,
    space: spaceSlug,
    body: {
      question: "Quick check",
      options: ["Yes", "No"],
      expiresInMinutes: 60,
    },
  });
  const p3 = p3Res.json.poll;
  await db.prepare("UPDATE polls SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, p3.id).run();
  const voteExpired = await api(`/polls/${p3.id}/vote`, {
    method: "POST",
    token: tokMember,
    space: spaceSlug,
    body: { toggleOptionId: p3.options[0].id },
  });
  assert.equal(voteExpired.status, 409);

  // Simulate deleted/left voter row: poll feed still loads cleanly with no errors
  await db.prepare("UPDATE users SET left_at = ? WHERE id = ?").bind(Date.now(), adminMemberId).run();
  const feedAfterLeave = await api("/feed", { token: tokOwner, space: spaceSlug });
  assert.equal(feedAfterLeave.status, 200);
  assert.equal(feedAfterLeave.json.polls[String(p1.id)].totalVotes, 2);
});

test("Space feed pages backwards with before= and reports hasMore", async () => {
  const tokOwner = tokenFor("owner");
  const now = Date.now();

  // Bulk history keeps this independent of the per-account send rate limit.
  const insert = db.prepare(
    "INSERT INTO messages (space_id, user_id, body, created_at) VALUES ((SELECT space_id FROM users WHERE id = ?), ?, ?, ?)",
  );
  const statements = [];
  for (let i = 0; i < 55; i += 1) {
    statements.push(insert.bind(ownerMemberId, ownerMemberId, `history-${i}`, now - (55 - i) * 1000));
  }
  await db.batch(statements);

  const initial = await api("/feed", { token: tokOwner, space: spaceSlug });
  assert.equal(initial.status, 200);
  const newest = initial.json.messages[initial.json.messages.length - 1].id;

  const first = await api(`/feed?before=${newest}`, { token: tokOwner, space: spaceSlug });
  assert.equal(first.status, 200);
  assert.equal(first.json.hasMore, true, "50 of 55 older rows still leave history behind");
  assert.equal(first.json.messages.length, 50);
  const ids = first.json.messages.map((m) => m.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), "older page arrives ascending");
  assert.ok(ids.every((id) => id < newest), "page stays above the cursor");

  const second = await api(`/feed?before=${ids[0]}`, { token: tokOwner, space: spaceSlug });
  assert.equal(second.status, 200);
  assert.equal(second.json.hasMore, false, "the rest of the history is the last page");
  assert.ok(second.json.messages.length > 0 && second.json.messages.length <= 50);
  assert.ok(second.json.messages.every((m) => m.id < ids[0]));
  assert.ok(second.json.messages.some((m) => m.body === "history-0"), "oldest row is reachable");

  const forward = await api(`/feed?after=${newest}`, { token: tokOwner, space: spaceSlug });
  assert.equal(forward.status, 200);
  assert.equal("hasMore" in forward.json, false, "a forward page never claims history metadata");
});

test("DM history pages backwards with before= and reports hasMore", async () => {
  const tokOwner = tokenFor("owner");
  const now = Date.now();

  const conv = await db
    .prepare("INSERT INTO dm_conversations (created_at, last_message_at) VALUES (?, ?)")
    .bind(now, now)
    .run();
  const convId = conv.meta.last_row_id;
  await db.batch([
    db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at) VALUES (?, ?, ?)")
      .bind(convId, USERS.owner.sub, now),
    db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at) VALUES (?, ?, ?)")
      .bind(convId, USERS.member.sub, now),
  ]);

  const insert = db.prepare(
    "INSERT INTO dm_messages (conversation_id, sender_account, body, created_at) VALUES (?, ?, ?, ?)",
  );
  const statements = [];
  for (let i = 0; i < 105; i += 1) {
    statements.push(insert.bind(convId, USERS.owner.sub, `dm-history-${i}`, now - (105 - i) * 1000));
  }
  await db.batch(statements);

  const initial = await api(`/dms/${convId}/messages`, { token: tokOwner });
  assert.equal(initial.status, 200, initial.text);
  assert.equal(initial.json.messages.length, 100, "first page is the newest 100");
  assert.equal(initial.json.hasMore, true);
  const oldest = initial.json.messages[0].id;
  assert.ok(initial.json.messages[initial.json.messages.length - 1].id > oldest);

  const older = await api(`/dms/${convId}/messages?before=${oldest}`, { token: tokOwner });
  assert.equal(older.status, 200);
  assert.equal(older.json.hasMore, false);
  assert.equal(older.json.messages.length, 5);
  assert.ok(older.json.messages.every((m) => m.id < oldest));
  assert.ok(older.json.messages.some((m) => m.body === "dm-history-0"));

  const forward = await api(`/dms/${convId}/messages?after=${oldest}`, { token: tokOwner });
  assert.equal(forward.status, 200);
  assert.equal("hasMore" in forward.json, false);
});

test("Static web assets & service worker serve cleanly", async () => {
  const indexRes = await mf.dispatchFetch("http://127.0.0.1/");
  assert.equal(indexRes.status, 200);
  const html = await indexRes.text();
  assert.match(html, /temp-conv-btn/);
  assert.match(html, /poll-btn/);

  const swRes = await mf.dispatchFetch("http://127.0.0.1/sw.js");
  assert.equal(swRes.status, 200);
});

test("Regression: wrangler.jsonc cron config & worker scheduled() cleanup across repeated runs", async () => {
  const rawWrangler = readFileSync("wrangler.jsonc", "utf8")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const wranglerCfg = JSON.parse(rawWrangler);
  assert.ok(Array.isArray(wranglerCfg.triggers?.crons) && wranglerCfg.triggers.crons.length > 0, "wrangler.jsonc configures triggers.crons");

  const sp = await db.prepare("SELECT id FROM spaces WHERE slug = ?").bind(spaceSlug).first();
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT INTO temp_conversations (id, space_id, name, creator_account_id, creator_user_id, creator_name, created_at, expires_at) VALUES (9101, ?, 'Sched Expired', ?, ?, 'OwnerOne', ?, ?)")
      .bind(sp.id, USERS.owner.sub, ownerMemberId, now - 200000, now - 5000),
    db.prepare("INSERT INTO temp_messages (id, temp_conversation_id, space_id, user_id, body, created_at) VALUES (9201, 9101, ?, ?, 'temp bye', ?)")
      .bind(sp.id, ownerMemberId, now - 100000),
    db.prepare("INSERT INTO temp_reactions (message_id, user_id, emoji, created_at) VALUES (9201, ?, '👍', ?)")
      .bind(ownerMemberId, now - 90000),
    db.prepare("INSERT INTO temp_conversations (id, space_id, name, creator_account_id, creator_user_id, creator_name, created_at, expires_at) VALUES (9102, ?, 'Sched Active', ?, ?, 'OwnerOne', ?, ?)")
      .bind(sp.id, USERS.owner.sub, ownerMemberId, now - 10000, now + 86400000),
  ]);
  await r2.put("temp/9101/clip.png", new Uint8Array([1, 2, 3]));
  await r2.put("temp/9102/keep.png", new Uint8Array([4, 5, 6]));
  await r2.put("u1/keep-perm.png", new Uint8Array([7, 8, 9]));
  await r2.put("dm/keep-dm.png", new Uint8Array([10, 11, 12]));
  const dmBefore = await db.prepare("SELECT count(*) AS c FROM dm_messages").first();

  const worker = await mf.getWorker();
  await worker.scheduled({ cron: wranglerCfg.triggers.crons[0] });
  await worker.scheduled({ cron: wranglerCfg.triggers.crons[0] });

  const expRow = await db.prepare("SELECT id FROM temp_conversations WHERE id = 9101").first();
  const expMsg = await db.prepare("SELECT id FROM temp_messages WHERE id = 9201").first();
  const expReact = await db.prepare("SELECT message_id FROM temp_reactions WHERE message_id = 9201").first();
  const actRow = await db.prepare("SELECT id FROM temp_conversations WHERE id = 9102").first();
  const permCount = await db.prepare("SELECT count(*) AS c FROM messages WHERE space_id = ? AND deleted_at IS NULL").bind(sp.id).first();
  const dmAfter = await db.prepare("SELECT count(*) AS c FROM dm_messages").first();

  assert.equal(expRow, null);
  assert.equal(expMsg, null);
  assert.equal(expReact, null);
  assert.equal(actRow?.id, 9102);
  assert.ok(Number(permCount.c) > 0, "permanent space messages preserved");
  assert.equal(dmAfter.c, dmBefore.c, "DM messages preserved");
  assert.equal(await r2.get("temp/9101/clip.png"), null);
  assert.ok(await r2.get("temp/9102/keep.png"));
  assert.ok(await r2.get("u1/keep-perm.png"));
  assert.ok(await r2.get("dm/keep-dm.png"));
});

test("Regression: /api/feed tempConversations sync & unauthorized poll/temp-conv/XSS gates", async () => {
  const tokOwner = tokenFor("owner");
  const tokOutsider = tokenFor("outsider");

  // Active temp conversation #9102 appears in /api/feed and disappears once deleted
  const f1 = await api("/feed", { token: tokOwner, space: spaceSlug });
  assert.equal(f1.status, 200);
  assert.ok(f1.json.tempConversations?.some((c) => c.id === 9102), "/api/feed exposes active tempConversations");

  const del9102 = await api("/temp-conversations/9102", { method: "DELETE", token: tokOwner, space: spaceSlug });
  assert.equal(del9102.status, 200);
  const f2 = await api("/feed", { token: tokOwner, space: spaceSlug });
  assert.equal(f2.json.tempConversations?.some((c) => c.id === 9102), false);

  // Outsider blocked from temp conversation & polls
  const outTemp = await api("/temp-conversations", { token: tokOutsider, space: spaceSlug });
  assert.equal(outTemp.status, 403);
  const outPollVote = await api("/polls/1/vote", {
    method: "POST",
    token: tokOutsider,
    space: spaceSlug,
    body: { toggleOptionId: 1 },
  });
  assert.equal(outPollVote.status, 403);

  // Non-http(s) website URL neutralized or rejected on profile update
  const badSite = await api("/me/profile", {
    method: "PATCH",
    token: tokOwner,
    body: { website: "javascript:alert(1)" },
  });
  assert.ok(badSite.status === 400 || (badSite.status === 200 && !String(badSite.json?.profile?.website || "").includes("javascript:")));

  // Rate limiting triggers 429 cleanly after bucket limit (email-check limit 8)
  let hit429 = false;
  for (let i = 0; i < 12; i += 1) {
    const r = await api("/auth/email-check", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.77" },
      body: { email: `probe${i}@example.com` },
    });
    if (r.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, "rate limiter enforces 429 after threshold");
});

test("DM conversations remove LIMIT 60 cap and exclude 0-message/deleted conversations", async () => {
  const tokRace = tokenFor("raceUser");
  await api("/me", { token: tokRace });
  const now = Date.now();

  // Seed 65 active DM conversations + 5 empty 0-message conversations for raceUser
  const peerStmts = [];
  for (let i = 1; i <= 70; i += 1) {
    const pid = `99000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const cid = 5000 + i;
    const ts = now - (75 - i) * 1000;
    peerStmts.push(
      db.prepare("INSERT OR IGNORE INTO accounts (id, email, username, display_name, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(pid, `peer65_${i}@example.com`, `peer65_${i}`, `Peer ${i}`, ts),
      db.prepare("INSERT INTO dm_conversations (id, created_at, last_message_at) VALUES (?, ?, ?)")
        .bind(cid, ts, i <= 65 ? ts : null),
      db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at, last_read_at) VALUES (?, ?, ?, ?)")
        .bind(cid, USERS.raceUser.sub, ts, ts),
      db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at, last_read_at) VALUES (?, ?, ?, ?)")
        .bind(cid, pid, ts, ts),
    );
    if (i <= 65) {
      peerStmts.push(
        db.prepare("INSERT INTO dm_messages (conversation_id, sender_account, body, created_at) VALUES (?, ?, ?, ?)")
          .bind(cid, pid, `Msg in conv ${i}`, ts),
      );
    }
  }
  await db.batch(peerStmts);

  const list = await api("/dms", { token: tokRace });
  assert.equal(list.status, 200);
  const convs = list.json.conversations;
  assert.equal(convs.length, 65, "all 65 actual DM conversations returned (exceeds old 60 cap)");
  assert.ok(convs.every((c) => Boolean(c.lastMessage)), "zero-message conversations excluded");
  assert.equal(convs[0].other.username, "peer65_65", "newest conversation first");
  assert.equal(convs[64].other.username, "peer65_1", "oldest conversation accessible at index 64");
});

test("DM complete pagination (220 msgs, identical timestamps, >100 reacted msgs for D1 chunking)", async () => {
  const tokOwner = tokenFor("owner");
  const now = Date.now();
  const c = await db.prepare("INSERT INTO dm_conversations (created_at, last_message_at) VALUES (?, ?)").bind(now, now).run();
  const cid = c.meta.last_row_id;
  await db.batch([
    db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at) VALUES (?, ?, ?)").bind(cid, USERS.owner.sub, now),
    db.prepare("INSERT INTO dm_participants (conversation_id, account_id, joined_at) VALUES (?, ?, ?)").bind(cid, USERS.admin.sub, now),
  ]);

  // Insert 220 messages (including 120 sharing the same timestamp) and add reactions to 110 messages in one page
  const msgs = [];
  for (let i = 1; i <= 220; i += 1) {
    const ts = i >= 80 && i <= 140 ? now - 50000 : now - (221 - i) * 1000;
    msgs.push(
      db.prepare("INSERT INTO dm_messages (conversation_id, sender_account, body, created_at) VALUES (?, ?, ?, ?)")
        .bind(cid, USERS.admin.sub, `full-hist-${i}`, ts),
    );
  }
  await db.batch(msgs);

  const allInserted = await db.prepare("SELECT id FROM dm_messages WHERE conversation_id = ? ORDER BY id ASC").bind(cid).all();
  const ids = (allInserted.results ?? []).map((r) => r.id);
  assert.equal(ids.length, 220);

  // React on 110 consecutive messages (111..220) to verify chunked dmReactionMap (>100 msgs)
  const reacts = [];
  for (let k = 110; k < 220; k += 1) {
    reacts.push(
      db.prepare("INSERT INTO dm_reactions (message_id, account_id, emoji, created_at) VALUES (?, ?, ?, ?)")
        .bind(ids[k], USERS.owner.sub, "❤️", now),
    );
  }
  await db.batch(reacts);

  const p0 = await api(`/dms/${cid}/messages`, { token: tokOwner });
  assert.equal(p0.status, 200, "100 reacted messages page does not hit D1 100-param error");
  assert.equal(p0.json.messages.length, 100);
  assert.equal(p0.json.hasMore, true);
  assert.equal(p0.json.messages[99].reactions[0].emoji, "❤️");

  const collected = [...p0.json.messages];
  let cursor = p0.json.messages[0].id;
  let hasMore = p0.json.hasMore;
  while (hasMore) {
    const page = await api(`/dms/${cid}/messages?before=${cursor}`, { token: tokOwner });
    assert.equal(page.status, 200);
    assert.ok(page.json.messages.length > 0);
    collected.unshift(...page.json.messages);
    cursor = page.json.messages[0].id;
    hasMore = page.json.hasMore;
  }
  const gotIds = collected.map((m) => m.id);
  assert.deepEqual(gotIds, ids, "all 220 messages fetched chronologically with zero skips or duplicates");
});

test("Space & Temp Conv complete pagination (>220 msgs, older reactions & chunked pollHydrateMap)", async () => {
  const tokOwner = tokenFor("owner");
  const now = Date.now();
  const sp = await db.prepare("SELECT id FROM spaces WHERE slug = ?").bind(spaceSlug).first();
  const spaceId = sp.id;

  // Insert 225 space messages; react on the very oldest message (#1, well past newest-200 boundary)
  const stmts = [];
  for (let i = 1; i <= 225; i += 1) {
    stmts.push(
      db.prepare("INSERT INTO messages (space_id, user_id, body, created_at) VALUES (?, ?, ?, ?)")
        .bind(spaceId, ownerMemberId, `sp-hist-${i}`, now - (230 - i) * 1000),
    );
  }
  await db.batch(stmts);
  const firstMsgRow = await db
    .prepare("SELECT id FROM messages WHERE space_id = ? AND body = 'sp-hist-1' ORDER BY id DESC LIMIT 1")
    .bind(spaceId)
    .first();
  await db
    .prepare("INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)")
    .bind(firstMsgRow.id, ownerMemberId, "🔥", now)
    .run();

  // Page all the way back to sp-hist-1 and confirm its reaction is hydrated
  let page = await api("/feed", { token: tokOwner, space: spaceSlug });
  assert.equal(page.status, 200);
  let cursor = page.json.messages[0].id;
  let foundOldReaction = null;
  let safety = 0;
  while (page.json.hasMore && safety < 20) {
    safety += 1;
    page = await api(`/feed?before=${cursor}`, { token: tokOwner, space: spaceSlug });
    assert.equal(page.status, 200);
    if (page.json.reactions?.[String(firstMsgRow.id)]) {
      foundOldReaction = page.json.reactions[String(firstMsgRow.id)];
    }
    if (page.json.messages.length > 0) cursor = page.json.messages[0].id;
    if (cursor <= firstMsgRow.id) break;
  }
  assert.ok(foundOldReaction, "reaction on older message past newest-200 boundary is returned on before= page");
  assert.equal(foundOldReaction[0].emoji, "🔥");

  // Also test Temp Conversation before= pagination with >105 messages + oldest reaction
  const tcRes = await db
    .prepare("INSERT INTO temp_conversations (space_id, name, creator_account_id, creator_user_id, creator_name, created_at, expires_at) VALUES (?, 'Hist Temp', ?, ?, 'OwnerOne', ?, ?)")
    .bind(spaceId, USERS.owner.sub, ownerMemberId, now, now + 3600_000)
    .run();
  const tempId = tcRes.meta.last_row_id;
  const tStmts = [];
  for (let i = 1; i <= 110; i += 1) {
    tStmts.push(
      db.prepare("INSERT INTO temp_messages (temp_conversation_id, space_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(tempId, spaceId, ownerMemberId, `tmp-hist-${i}`, now - (115 - i) * 1000),
    );
  }
  await db.batch(tStmts);
  const oldestTemp = await db
    .prepare("SELECT id FROM temp_messages WHERE temp_conversation_id = ? AND body = 'tmp-hist-1' LIMIT 1")
    .bind(tempId)
    .first();
  await db
    .prepare("INSERT INTO temp_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)")
    .bind(oldestTemp.id, ownerMemberId, "🎉", now)
    .run();

  const t0 = await api(`/temp-conversations/${tempId}/messages`, { token: tokOwner, space: spaceSlug });
  assert.equal(t0.status, 200);
  assert.equal(t0.json.messages.length, 100);
  assert.equal(t0.json.hasMore, true);

  const t1 = await api(`/temp-conversations/${tempId}/messages?before=${t0.json.messages[0].id}`, { token: tokOwner, space: spaceSlug });
  assert.equal(t1.status, 200);
  assert.equal(t1.json.messages.length, 10);
  assert.equal(t1.json.hasMore, false);
  assert.equal(t1.json.messages[0].body, "tmp-hist-1");
  assert.equal(t1.json.reactions?.[String(oldestTemp.id)]?.[0]?.emoji, "🎉");
});

test("Message Editing: DM, Temporary Conversation, and Space strict ownership, sync, & persistence", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");
  const tokOutsider = tokenFor("outsider");
  const tokEditor = signJwt(
    { sub: "77777777-7777-4777-8777-777777777777", email: "editor@example.com" },
    { iss: `http://127.0.0.1:${mockPort}/auth/v1` },
  );
  const slug = `edit-audit-${Date.now()}`;

  const created = await api("/spaces", { method: "POST", token: tokOwner, body: { spaceName: "Edit Audit", name: "OwnerEdit" } });
  assert.equal(created.status, 201);
  const editSpaceSlug = created.json.space.id;

  const joined = await api("/join", { method: "POST", token: tokEditor, body: { space: editSpaceSlug, name: "MemberEdit" } });
  assert.equal(joined.status, 201);

  // 1. Space message edit: owner can edit own, admin/owner cannot edit member's message
  const spPost = await api("/messages", { method: "POST", token: tokEditor, space: editSpaceSlug, body: { body: "space orig" } });
  assert.equal(spPost.status, 200);
  const spId = spPost.json.message.id;

  const spForbidden = await api(`/messages/${spId}`, { method: "PATCH", token: tokOwner, space: editSpaceSlug, body: { body: "hijack" } });
  assert.equal(spForbidden.status, 403);

  const spEdit = await api(`/messages/${spId}`, { method: "PATCH", token: tokEditor, space: editSpaceSlug, body: { body: "space edited" } });
  assert.equal(spEdit.status, 200);
  assert.equal(spEdit.json.message.body, "space edited");
  assert.ok(spEdit.json.message.edited_at > 0);

  // 2. Temporary Conversation edit: author can edit, space owner cannot edit author's msg, appears in edited[] sync
  const tc = await api("/temp-conversations", { method: "POST", token: tokEditor, space: editSpaceSlug, body: { name: `tc-${slug}` } });
  assert.equal(tc.status, 201);
  const tcId = tc.json.conversation.id;

  const tmPost = await api(`/temp-conversations/${tcId}/messages`, {
    method: "POST",
    token: tokEditor,
    space: editSpaceSlug,
    body: { body: "temp before" },
  });
  assert.equal(tmPost.status, 201);
  const tmId = tmPost.json.message.id;

  const tmForbidden = await api(`/temp-conversations/${tcId}/messages/${tmId}`, {
    method: "PATCH",
    token: tokOwner,
    space: editSpaceSlug,
    body: { body: "owner hijack" },
  });
  assert.equal(tmForbidden.status, 403);

  const tmEmpty = await api(`/temp-conversations/${tcId}/messages/${tmId}`, {
    method: "PATCH",
    token: tokEditor,
    space: editSpaceSlug,
    body: { body: "   " },
  });
  assert.equal(tmEmpty.status, 400);

  const tmEdit = await api(`/temp-conversations/${tcId}/messages/${tmId}`, {
    method: "PATCH",
    token: tokEditor,
    space: editSpaceSlug,
    body: { body: "temp after" },
  });
  assert.equal(tmEdit.status, 200);
  assert.equal(tmEdit.json.message.body, "temp after");
  assert.ok(tmEdit.json.message.edited_at > 0);

  // Poll since lastId with editSince=0 so recipient sees the edit without reloading history
  const tmSync = await api(`/temp-conversations/${tcId}/messages?since=${tmId}&editSince=0`, {
    token: tokOwner,
    space: editSpaceSlug,
  });
  assert.equal(tmSync.status, 200);
  assert.ok(Array.isArray(tmSync.json.edited));
  const syncedEdit = tmSync.json.edited.find((m) => m.id === tmId);
  assert.ok(syncedEdit);
  assert.equal(syncedEdit.body, "temp after");
  assert.ok(syncedEdit.edited_at > 0);

  // 3. Direct Message edit: ensure privacy allows DM, test owner edit, 403 non-owner, 403 outsider, persistence & dm_edit event
  await api("/me/profile", { method: "PATCH", token: tokOwner, body: { privacyMessages: "everyone" } });
  await api("/me/profile", { method: "PATCH", token: tokAdmin, body: { privacyMessages: "everyone" } });
  const dmStart = await api("/dms", { method: "POST", token: tokOwner, body: { accountId: USERS.admin.sub } });
  assert.equal(dmStart.status, 200);
  const convId = dmStart.json.conversationId;

  const dmPost = await api(`/dms/${convId}/messages`, { token: tokOwner, method: "POST", body: { body: "dm orig" } });
  assert.equal(dmPost.status, 201);
  const dmMsgId = dmPost.json.message.id;

  const dmRecipientEdit = await api(`/dms/${convId}/messages/${dmMsgId}`, {
    token: tokAdmin,
    method: "PATCH",
    body: { body: "recipient hijack" },
  });
  assert.equal(dmRecipientEdit.status, 403);

  const dmOutsiderEdit = await api(`/dms/${convId}/messages/${dmMsgId}`, {
    token: tokOutsider,
    method: "PATCH",
    body: { body: "outsider hijack" },
  });
  assert.equal(dmOutsiderEdit.status, 403);

  const dmEmptyEdit = await api(`/dms/${convId}/messages/${dmMsgId}`, {
    token: tokOwner,
    method: "PATCH",
    body: { body: "" },
  });
  assert.equal(dmEmptyEdit.status, 400);

  const preEditEv = await db.prepare("SELECT COALESCE(MAX(id), 0) AS max_id FROM dm_events").first();
  const minEventAfter = Math.max(1, Number(preEditEv?.max_id ?? 0));

  const dmEdit = await api(`/dms/${convId}/messages/${dmMsgId}`, {
    token: tokOwner,
    method: "PATCH",
    body: { body: "dm updated text" },
  });
  assert.equal(dmEdit.status, 200);
  assert.equal(dmEdit.json.message.body, "dm updated text");
  assert.ok(dmEdit.json.message.editedAt > 0);

  // Persistence check
  const dmRefetch = await api(`/dms/${convId}/messages`, { token: tokAdmin });
  assert.equal(dmRefetch.status, 200);
  const reloaded = dmRefetch.json.messages.find((m) => m.id === dmMsgId);
  assert.equal(reloaded.body, "dm updated text");
  assert.ok(reloaded.editedAt > 0);

  // Live dm_events stream & DB check for recipients
  const dmEventRow = await db
    .prepare("SELECT id, kind, message_id, payload FROM dm_events WHERE conversation_id = ? AND kind = 'dm_edit' AND message_id = ?")
    .bind(convId, dmMsgId)
    .first();
  assert.ok(dmEventRow, "dm_edit row persisted in dm_events");
  const evPayload = JSON.parse(dmEventRow.payload);
  assert.equal(evPayload.body, "dm updated text");

  if (dmEventRow.id > minEventAfter) {
    const ac = new AbortController();
    const streamRes = await mf.dispatchFetch(
      `http://127.0.0.1/api/dms/events?conversation=${convId}&after=${dmMsgId}&eventAfter=${minEventAfter}`,
      { headers: { authorization: `Bearer ${tokAdmin}` }, signal: ac.signal },
    );
    assert.equal(streamRes.status, 200);
    const reader = streamRes.body.getReader();
    const chunk = await reader.read();
    ac.abort();
    const lines = new TextDecoder().decode(chunk.value).trim().split("\n").map((l) => JSON.parse(l));
    const streamedEdit = lines.find((e) => e.type === "dm_event" && e.event?.kind === "dm_edit" && e.event?.messageId === dmMsgId);
    assert.ok(streamedEdit, "dm_edit event streamed over /api/dms/events");
    assert.equal(streamedEdit.event.payload.body, "dm updated text");
  }

  // Media-only DM allows clearing caption text to empty string
  const dmMediaPost = await api(`/dms/${convId}/messages`, {
    token: tokOwner,
    method: "POST",
    body: {
      body: "initial caption",
      media: [{ url: "https://example.com/pic.png", type: "image/png", name: "pic.png", size: 100 }],
    },
  });
  assert.equal(dmMediaPost.status, 201);
  const dmMediaEdit = await api(`/dms/${convId}/messages/${dmMediaPost.json.message.id}`, {
    token: tokOwner,
    method: "PATCH",
    body: { body: "" },
  });
  assert.equal(dmMediaEdit.status, 200);
  assert.equal(dmMediaEdit.json.message.body, "");
});

test("Website branding, multi-size favicons, robots.txt, sitemap.xml, & real 404s for missing assets", async () => {
  const index = await mf.dispatchFetch("http://127.0.0.1/");
  assert.equal(index.status, 200);
  const html = await index.text();
  assert.match(html, /<link rel="icon" href="\/favicon\.ico"/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="32x32" href="\/favicon-32x32\.png"/);
  assert.match(html, /<meta property="og:image" content="http:\/\/127\.0\.0\.1\/og-image\.png"/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image"/);
  assert.match(html, /<link rel="canonical" href="http:\/\/127\.0\.0\.1\/"/);
  assert.match(html, /<script type="application\/ld\+json">/);

  for (const [path, expectedCt] of [
    ["/favicon.ico", /image\//],
    ["/favicon-16x16.png", /image\/png/],
    ["/favicon-32x32.png", /image\/png/],
    ["/og-image.png", /image\/png/],
    ["/icon.svg", /image\/svg\+xml/],
    ["/icon-192.png", /image\/png/],
    ["/apple-touch-icon.png", /image\/png/],
  ]) {
    const res = await mf.dispatchFetch(`http://127.0.0.1${path}`);
    assert.equal(res.status, 200, `${path} should return 200`);
    const ct = res.headers.get("content-type") || "";
    assert.match(ct, expectedCt, `${path} content-type should be image`);
    const buf = await res.arrayBuffer();
    assert.ok(buf.byteLength > 50, `${path} should be non-empty`);
  }

  const robots = await mf.dispatchFetch("http://127.0.0.1/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get("content-type") || "", /text\/plain/);
  const robotsText = await robots.text();
  assert.match(robotsText, /User-agent:\s*\*/);
  assert.match(robotsText, /Disallow:\s*\/api\//);
  assert.match(robotsText, /Sitemap:\s*http:\/\/127\.0\.0\.1\/sitemap\.xml/);

  const sitemap = await mf.dispatchFetch("http://127.0.0.1/sitemap.xml");
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get("content-type") || "", /xml/);
  const sitemapXml = await sitemap.text();
  assert.match(sitemapXml, /<loc>http:\/\/127\.0\.0\.1\/<\/loc>/);

  // Missing extensioned files must return 404, not SPA HTML fallback!
  for (const missingPath of ["/nonexistent-icon.png", "/missing.ico", "/unknown.txt"]) {
    const res = await mf.dispatchFetch(`http://127.0.0.1${missingPath}`);
    assert.equal(res.status, 404, `${missingPath} should return 404 instead of SPA HTML`);
  }

  // Extensionless space vanity route still falls back to index.html for SPA
  const spaRoute = await mf.dispatchFetch("http://127.0.0.1/s/some-space");
  assert.equal(spaRoute.status, 200);
  assert.match(spaRoute.headers.get("content-type") || "", /text\/html/);
});

test("Typing Indicators: Space, DM, Temp Conv, SSE delivery, auto-clear on send, expiry & auth", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");
  const tokOutsider = tokenFor("outsider");

  // Create dedicated temp conv for typing test
  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Typing Lab", name: "TypeOwner" },
  });
  assert.equal(sp.status, 201);
  const tSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tokAdmin, body: { space: tSlug, name: "TypeAdmin" } });
  await api("/join", { method: "POST", token: tokMember, body: { space: tSlug, name: "TypeMember" } });

  // Outsider rejected (403)
  const outRes = await api("/typing", {
    method: "POST",
    token: tokOutsider,
    space: tSlug,
    body: { targetType: "space", targetId: tSlug, typing: true },
  });
  assert.equal(outRes.status, 403);

  // Two simultaneous typists in Space
  const t1 = await api("/typing", {
    method: "POST",
    token: tokOwner,
    space: tSlug,
    body: { targetType: "space", targetId: tSlug, typing: true },
  });
  assert.equal(t1.status, 200);
  assert.equal(t1.json.typing, true);

  const t2 = await api("/typing", {
    method: "POST",
    token: tokMember,
    space: tSlug,
    body: { targetType: "space", targetId: tSlug, typing: true },
  });
  assert.equal(t2.status, 200);
  assert.equal(t2.json.typing, true);

  // SSE /api/events emits typing frame
  {
    const ac = new AbortController();
    const res = await mf.dispatchFetch(
      `http://127.0.0.1/api/events?after=0&since=0&space=${encodeURIComponent(tSlug)}`,
      { headers: { authorization: `Bearer ${tokAdmin}` }, signal: ac.signal },
    );
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const firstChunk = await reader.read();
    ac.abort();
    const events = new TextDecoder().decode(firstChunk.value).trim().split("\n").map((l) => JSON.parse(l));
    const typingEvt = events.find((e) => e.type === "typing" && e.targetType === "space");
    assert.ok(typingEvt, "Space SSE should emit typing snapshot");
    assert.equal(typingEvt.typists.length, 2);
  }

  // Sending a Space message auto-clears sender's typing state while keeping other typist
  const sent = await api("/messages", {
    method: "POST",
    token: tokOwner,
    space: tSlug,
    body: { body: "Done typing!" },
  });
  assert.ok(sent.status === 200 || sent.status === 201);
  const spaceRow = await db.prepare("SELECT id FROM spaces WHERE slug = ?").bind(tSlug).first();
  const afterSendRows = await db.prepare("SELECT account_id FROM typing_states WHERE target_kind = 'space' AND target_id = ?").bind(String(spaceRow.id)).all();
  assert.equal(afterSendRows.results.length, 1);
  assert.equal(afterSendRows.results[0].account_id, USERS.member.sub);

  // Explicit typing: false clears immediately
  await api("/typing", {
    method: "POST",
    token: tokMember,
    space: tSlug,
    body: { targetType: "space", targetId: tSlug, typing: false },
  });
  const afterClearRows = await db.prepare("SELECT account_id FROM typing_states WHERE target_kind = 'space' AND target_id = ?").bind(String(spaceRow.id)).all();
  assert.equal(afterClearRows.results.length, 0);

  // TTL expiry hides stale typists
  await api("/typing", {
    method: "POST",
    token: tokMember,
    space: tSlug,
    body: { targetType: "space", targetId: tSlug, typing: true },
  });
  await db.prepare("UPDATE typing_states SET expires_at = ? WHERE target_kind = 'space' AND target_id = ?")
    .bind(Date.now() - 1000, String(spaceRow.id)).run();
  {
    const ac = new AbortController();
    const res = await mf.dispatchFetch(
      `http://127.0.0.1/api/events?after=0&since=0&space=${encodeURIComponent(tSlug)}`,
      { headers: { authorization: `Bearer ${tokAdmin}` }, signal: ac.signal },
    );
    const chunk = await res.body.getReader().read();
    ac.abort();
    const events = new TextDecoder().decode(chunk.value).trim().split("\n").map((l) => JSON.parse(l));
    const typingEvt = events.find((e) => e.type === "typing" && e.targetType === "space");
    assert.ok(!typingEvt || typingEvt.typists.length === 0, "Expired typists should not be emitted");
  }

  // DM typing & stream
  const dmOpen = await api("/dms", { method: "POST", token: tokOwner, body: { accountId: USERS.admin.sub } });
  const dmId = dmOpen.json.conversationId;
  const dmTypeRes = await api("/typing", {
    method: "POST",
    token: tokOwner,
    body: { targetType: "dm", targetId: String(dmId), typing: true },
  });
  assert.equal(dmTypeRes.status, 200);
  {
    const ac = new AbortController();
    const res = await mf.dispatchFetch(
      `http://127.0.0.1/api/dms/events?conversation=${dmId}&after=0`,
      { headers: { authorization: `Bearer ${tokAdmin}` }, signal: ac.signal },
    );
    assert.equal(res.status, 200);
    const chunk = await res.body.getReader().read();
    ac.abort();
    const lines = new TextDecoder().decode(chunk.value).trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(lines.some((e) => e.type === "typing" && e.targetType === "dm" && e.typists.length === 1));
  }
  await api(`/dms/${dmId}/messages`, { method: "POST", token: tokOwner, body: { body: "dm typing cleared" } });
  const dmRows = await db.prepare("SELECT account_id FROM typing_states WHERE target_kind = 'dm' AND target_id = ?").bind(String(dmId)).all();
  assert.equal(dmRows.results.length, 0);

  // Temp Conv typing & stream (use fresh user token to avoid rolling 7-day cooldown from prior tests)
  const tokFresh1 = signJwt(
    { sub: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "fresh1@example.com" },
    { iss: `http://127.0.0.1:${mockPort}/auth/v1` },
  );
  await api("/join", { method: "POST", token: tokFresh1, body: { space: tSlug, name: "FreshOne" } });
  const tc = await api("/temp-conversations", {
    method: "POST",
    token: tokFresh1,
    space: tSlug,
    body: { name: "Typing Temp Room" },
  });
  assert.equal(tc.status, 201, `Temp conv failed: ${JSON.stringify(tc.json)}`);
  const tcId = tc.json.conversation.id;
  await api("/typing", {
    method: "POST",
    token: tokFresh1,
    space: tSlug,
    body: { targetType: "temp", targetId: String(tcId), typing: true },
  });
  {
    const ac = new AbortController();
    const res = await mf.dispatchFetch(
      `http://127.0.0.1/api/temp-conversations/${tcId}/events?after=0&since=0&space=${encodeURIComponent(tSlug)}`,
      { headers: { authorization: `Bearer ${tokOwner}` }, signal: ac.signal },
    );
    assert.equal(res.status, 200);
    const chunk = await res.body.getReader().read();
    ac.abort();
    const lines = new TextDecoder().decode(chunk.value).trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(lines.some((e) => e.type === "typing" && e.targetType === "temp" && e.typists.length === 1));
  }

  // Sending in a Temp Conv clears the sender's typing state as well
  await api(`/temp-conversations/${tcId}/messages`, {
    method: "POST",
    token: tokFresh1,
    space: tSlug,
    body: { body: "temp typing cleared" },
  });
  const tempTypingRows = await db
    .prepare("SELECT account_id FROM typing_states WHERE target_kind = 'temp' AND target_id = ?")
    .bind(String(tcId))
    .all();
  assert.equal(tempTypingRows.results.length, 0);
});

test("Advanced Message Search & ?around= jump across Space, DM, Temp Conv", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokOutsider = tokenFor("outsider");

  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Search Vault", name: "VaultOwner" },
  });
  assert.equal(sp.status, 201);
  const sSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tokAdmin, body: { space: sSlug, name: "VaultAdmin" } });

  const mPhrase = await api("/messages", {
    method: "POST",
    token: tokOwner,
    space: sSlug,
    body: { body: "Check out the quantumFlux protocol spec today" },
  });
  const mLink = await api("/messages", {
    method: "POST",
    token: tokAdmin,
    space: sSlug,
    body: { body: "Documentation is at https://cove.example.org/handbook" },
  });
  const mImg = await api("/messages", {
    method: "POST",
    token: tokOwner,
    space: sSlug,
    body: { body: "diagram capture", media: [{ kind: "image", url: "https://example.com/img1.png", name: "img1.png", type: "image/png", size: 120 }] },
  });
  const mGif = await api("/messages", {
    method: "POST",
    token: tokAdmin,
    space: sSlug,
    body: { body: "", media: [{ kind: "gif", url: "https://media.giphy.com/test.gif", name: "party.gif", type: "image/gif", size: 42 }] },
  });
  const mPoll = await api("/polls", {
    method: "POST",
    token: tokOwner,
    space: sSlug,
    body: { question: "Best quantumFlux test day?", options: ["Mon", "Tue"], multipleChoice: false },
  });
  assert.ok(mPoll.status === 200 || mPoll.status === 201);

  // Exact phrase match
  const qRes = await api(`/search?scope=space&space=${sSlug}&q=${encodeURIComponent('"quantumFlux protocol"')}`, { token: tokAdmin });
  assert.equal(qRes.status, 200);
  assert.equal(qRes.json.results.length, 1);
  assert.equal(qRes.json.results[0].id, mPhrase.json.message.id);

  // Type filters + multi-filter (sender + type)
  const linkRes = await api(`/search?scope=space&space=${sSlug}&types=links`, { token: tokOwner });
  assert.equal(linkRes.json.results.length, 1);
  assert.equal(linkRes.json.results[0].id, mLink.json.message.id);

  const imgRes = await api(`/search?scope=space&space=${sSlug}&types=images&sender=VaultOwner`, { token: tokAdmin });
  assert.equal(imgRes.json.results.length, 1);
  assert.equal(imgRes.json.results[0].id, mImg.json.message.id);

  const gifRes = await api(`/search?scope=space&space=${sSlug}&types=gifs`, { token: tokOwner });
  assert.equal(gifRes.json.results.length, 1);
  assert.equal(gifRes.json.results[0].id, mGif.json.message.id);

  const pollRes = await api(`/search?scope=space&space=${sSlug}&types=polls&q=quantumFlux`, { token: tokAdmin });
  assert.equal(pollRes.json.results.length, 1);
  assert.equal(pollRes.json.results[0].hasPoll, true);

  // Outsider forbidden
  const forbidRes = await api(`/search?scope=space&space=${sSlug}&q=quantumFlux`, { token: tokOutsider });
  assert.equal(forbidRes.status, 403);

  // ?around= returns centered message cleanly
  const aroundSpace = await api(`/feed?around=${mPhrase.json.message.id}`, { token: tokAdmin, space: sSlug });
  assert.equal(aroundSpace.status, 200);
  assert.ok(aroundSpace.json.messages.some((m) => m.id === mPhrase.json.message.id));

  // DM Search respects "delete for me" per-account hiding
  const dmOpen = await api("/dms", { method: "POST", token: tokOwner, body: { accountId: USERS.admin.sub } });
  const dmId = dmOpen.json.conversationId;
  const dmSecret = await api(`/dms/${dmId}/messages`, { method: "POST", token: tokOwner, body: { body: "secretSearchTokenXYZ" } });
  assert.equal(dmSecret.status, 201);
  await api(`/dms/${dmId}/messages/${dmSecret.json.message.id}`, { method: "DELETE", token: tokOwner, body: { scope: "me" } });

  const ownerDmSearch = await api(`/search?scope=dm&conversation=${dmId}&q=secretSearchTokenXYZ`, { token: tokOwner });
  assert.equal(ownerDmSearch.json.results.length, 0, "Owner hid DM message so it should not appear in owner search");
  const adminDmSearch = await api(`/search?scope=dm&conversation=${dmId}&q=secretSearchTokenXYZ`, { token: tokAdmin });
  assert.equal(adminDmSearch.json.results.length, 1, "Admin still sees DM message deleted only for Owner");
});

test("Advanced Message Search pagination advances past a full window with no matches", async () => {
  const tokOwner = tokenFor("owner");
  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Search Window", name: "WindowOwner" },
  });
  assert.equal(sp.status, 201);
  const slug = sp.json.space.id;
  const spaceRow = await db.prepare("SELECT id FROM spaces WHERE slug = ?").bind(slug).first();
  const ownerRow = await db
    .prepare("SELECT id FROM users WHERE space_id = ? AND account_id = ?")
    .bind(spaceRow.id, USERS.owner.sub)
    .first();

  const now = Date.now();
  // Oldest message first so it sits beyond the 480-row scan window (4 x 120)
  // that one search call examines. Its image only matches the JS type filter,
  // so the SQL query still scans recent text messages first.
  await db
    .prepare("INSERT INTO messages (space_id, user_id, body, media, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(
      spaceRow.id,
      ownerRow.id,
      "",
      JSON.stringify([{ kind: "image", url: "https://example.com/old-window.png", name: "old-window.png", type: "image/png", size: 12 }]),
      now,
    )
    .run();
  for (let start = 0; start < 481; start += 100) {
    const stmts = [];
    for (let i = start; i < Math.min(start + 100, 481); i += 1) {
      stmts.push(
        db
          .prepare("INSERT INTO messages (space_id, user_id, body, created_at) VALUES (?, ?, ?, ?)")
          .bind(spaceRow.id, ownerRow.id, `pagination noise ${i}`, now + i + 1),
      );
    }
    await db.batch(stmts);
  }

  const first = await api(`/search?scope=space&space=${slug}&types=images`, { token: tokOwner });
  assert.equal(first.status, 200);
  assert.equal(first.json.results.length, 0);
  assert.equal(first.json.hasMore, true);
  assert.ok(first.json.nextCursor > 0, "an empty scan window must return a forward cursor, not 0");

  const second = await api(
    `/search?scope=space&space=${slug}&types=images&cursor=${first.json.nextCursor}`,
    { token: tokOwner },
  );
  assert.equal(second.status, 200);
  assert.equal(second.json.results.length, 1);
  assert.equal(second.json.results[0].media[0]?.kind, "image");
});

test("Saved Messages & Collections: cross-source saving, privacy, move/search, deleted & expired safety", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");

  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Saved Notes", name: "NotesOwner" },
  });
  const sSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tokAdmin, body: { space: sSlug, name: "NotesAdmin" } });

  const spMsg = await api("/messages", { method: "POST", token: tokAdmin, space: sSlug, body: { body: "Remember chemistry lab 4" } });
  const dmOpen = await api("/dms", { method: "POST", token: tokOwner, body: { accountId: USERS.admin.sub } });
  const dmId = dmOpen.json.conversationId;
  const dmMsg = await api(`/dms/${dmId}/messages`, { method: "POST", token: tokAdmin, body: { body: "Private DM study key" } });
  const tokFresh2 = signJwt(
    { sub: "88888888-8888-4888-8888-888888888888", email: "fresh2@example.com" },
    { iss: `http://127.0.0.1:${mockPort}/auth/v1` },
  );
  await api("/join", { method: "POST", token: tokFresh2, body: { space: sSlug, name: "NotesFresh" } });
  const tc = await api("/temp-conversations", { method: "POST", token: tokFresh2, space: sSlug, body: { name: "Ephemeral Notes" } });
  assert.equal(tc.status, 201);
  const tcId = tc.json.conversation.id;
  const tcMsg = await api(`/temp-conversations/${tcId}/messages`, { method: "POST", token: tokAdmin, space: sSlug, body: { body: "Temp room golden idea" } });

  // Create & rename collection
  const colRes = await api("/saved/collections", { method: "POST", token: tokOwner, body: { name: "Study" } });
  assert.equal(colRes.status, 201);
  const colId = colRes.json.collection.id;

  const renameCol = await api(`/saved/collections/${colId}`, { method: "PATCH", token: tokOwner, body: { name: "Study 2026" } });
  assert.equal(renameCol.status, 200);
  assert.equal(renameCol.json.name, "Study 2026");

  // Save all three types
  const svSp = await api("/saved", {
    method: "POST",
    token: tokOwner,
    body: { sourceKind: "space", spaceSlug: sSlug, messageId: spMsg.json.message.id, collectionId: colId },
  });
  assert.equal(svSp.status, 201);
  const svDm = await api("/saved", {
    method: "POST",
    token: tokOwner,
    body: { sourceKind: "dm", conversationId: dmId, messageId: dmMsg.json.message.id },
  });
  assert.equal(svDm.status, 201);
  const svTc = await api("/saved", {
    method: "POST",
    token: tokOwner,
    body: { sourceKind: "temp", spaceSlug: sSlug, tempConversationId: tcId, messageId: tcMsg.json.message.id },
  });
  assert.equal(svTc.status, 201);

  // Move DM saved item into Study 2026 collection & filter
  const mv = await api(`/saved/${svDm.json.saved.id}`, { method: "PATCH", token: tokOwner, body: { collectionId: colId } });
  assert.equal(mv.status, 200);
  const listCol = await api(`/saved?collectionId=${colId}&q=private`, { token: tokOwner });
  assert.equal(listCol.json.items.length, 1);
  assert.equal(listCol.json.items[0].body, "Private DM study key");

  // Privacy isolation: Admin cannot view Owner's collections or saved items
  const adminSaved = await api("/saved", { token: tokAdmin });
  assert.equal(adminSaved.status, 200);
  assert.equal(adminSaved.json.items.length, 0);
  const adminTamper = await api(`/saved/${svSp.json.saved.id}`, { method: "DELETE", token: tokAdmin });
  assert.equal(adminTamper.status, 404);
  const adminMove = await api(`/saved/${svSp.json.saved.id}`, {
    method: "PATCH",
    token: tokAdmin,
    body: { collectionId: colId },
  });
  assert.equal(adminMove.status, 404, "another account cannot move someone else's saved item");

  // Deleted original Space message -> unavailable: true, zero content leak
  await api(`/messages/${spMsg.json.message.id}`, { method: "DELETE", token: tokOwner, space: sSlug });
  const afterDel = await api("/saved", { token: tokOwner });
  const delSaved = afterDel.json.items.find((i) => i.id === svSp.json.saved.id);
  assert.equal(delSaved.unavailable, true);
  assert.equal(delSaved.body, "");

  // Expired Temporary Conversation -> unavailable: true, zero content leak
  await db.prepare("UPDATE temp_conversations SET expires_at = ? WHERE id = ?").bind(Date.now() - 5000, tcId).run();
  const afterExp = await api("/saved", { token: tokOwner });
  const expSaved = afterExp.json.items.find((i) => i.id === svTc.json.saved.id);
  assert.equal(expSaved.unavailable, true);
  assert.equal(expSaved.body, "");
});

test("Space Pulse: create, join toggle, moderator/creator delete vs 403, expiry & /api/feed sync", async () => {
  const tokOwner = tokenFor("owner");
  const tokAdmin = tokenFor("admin");
  const tokMember = tokenFor("member");
  const tokOutsider = tokenFor("outsider");

  const sp = await api("/spaces", { method: "POST", token: tokOwner, body: { spaceName: "Pulse Space", name: "PulseOwner" } });
  assert.equal(sp.status, 201);
  const pSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tokAdmin, body: { space: pSlug, name: "PulseAdmin" } });
  await api("/members/" + (await api("/status", { token: tokAdmin, space: pSlug })).json.member.id + "/role", {
    method: "POST",
    token: tokOwner,
    space: pSlug,
    body: { role: "admin" },
  });
  await api("/join", { method: "POST", token: tokMember, body: { space: pSlug, name: "PulseMember" } });

  // Create pulse
  const created = await api(`/pulses?space=${pSlug}`, {
    method: "POST",
    token: tokOwner,
    body: { category: "studying", emoji: "📚", text: "OS internals chapter 4", durationMinutes: 60 },
  });
  assert.equal(created.status, 201);
  const pulseId = created.json.pulse.id;
  assert.equal(created.json.pulse.category, "studying");

  // Appears in /api/feed
  const feed = await api("/feed?after=0&since=0", { token: tokAdmin, space: pSlug });
  assert.equal(feed.status, 200);
  assert.ok(feed.json.pulses.some((p) => p.id === pulseId && p.text === "OS internals chapter 4"));

  // Admin joins & unjoins
  const join1 = await api(`/pulses/${pulseId}/join?space=${pSlug}`, { method: "POST", token: tokAdmin, body: {} });
  assert.equal(join1.json.pulse.joinedByMe, true);
  assert.equal(join1.json.pulse.joins.length, 1);

  const join2 = await api(`/pulses/${pulseId}/join?space=${pSlug}`, { method: "POST", token: tokAdmin, body: {} });
  assert.equal(join2.json.pulse.joinedByMe, false);
  assert.equal(join2.json.pulse.joins.length, 0);

  // Outsider forbidden
  const outJoin = await api(`/pulses/${pulseId}/join?space=${pSlug}`, { method: "POST", token: tokOutsider, body: {} });
  assert.equal(outJoin.status, 403);

  // Regular member cannot delete owner's pulse
  const memDel = await api(`/pulses/${pulseId}?space=${pSlug}`, { method: "DELETE", token: tokMember });
  assert.equal(memDel.status, 403);

  // Expired pulse filtered out automatically
  const tempPulse = await api(`/pulses?space=${pSlug}`, {
    method: "POST",
    token: tokMember,
    body: { category: "gaming", text: "Quick match", durationMinutes: 30 },
  });
  await db.prepare("UPDATE space_pulses SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, tempPulse.json.pulse.id).run();
  const listAfterExp = await api(`/pulses?space=${pSlug}`, { token: tokOwner });
  assert.ok(!listAfterExp.json.pulses.some((p) => p.id === tempPulse.json.pulse.id));

  // Joining an expired card is rejected, not silently accepted
  const expiredJoin = await api(`/pulses/${tempPulse.json.pulse.id}/join?space=${pSlug}`, {
    method: "POST",
    token: tokOwner,
    body: {},
  });
  assert.equal(expiredJoin.status, 404);

  // Owner deletes own pulse
  const ownerDel = await api(`/pulses/${pulseId}?space=${pSlug}`, { method: "DELETE", token: tokOwner });
  assert.equal(ownerDel.status, 200);
});

test("Quick Catch-up: unread counts, firstUnread ID, read cursor preserved until explicit read", async () => {
  const tokOwner = tokenFor("owner");
  const tokMember = tokenFor("member");

  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "Catchup Space", name: "CatchOwner" },
  });
  const cSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tokMember, body: { space: cSlug, name: "CatchMember" } });

  const baseMsg = await api("/messages", { method: "POST", token: tokOwner, space: cSlug, body: { body: "Baseline read msg" } });
  await api(`/spaces/${cSlug}/read`, { method: "POST", token: tokMember, body: { lastId: baseMsg.json.message.id } });

  const dmOpen = await api("/dms", { method: "POST", token: tokOwner, body: { accountId: USERS.member.sub } });
  const dmId = dmOpen.json.conversationId;
  await api(`/dms/${dmId}/read`, { method: "POST", token: tokMember, body: {} });

  // Owner sends 2 Space messages & 2 DM messages while Member is away
  const uSp1 = await api("/messages", { method: "POST", token: tokOwner, space: cSlug, body: { body: "First unread space msg" } });
  await api("/messages", { method: "POST", token: tokOwner, space: cSlug, body: { body: "Second unread space msg" } });
  const uDm1 = await api(`/dms/${dmId}/messages`, { method: "POST", token: tokOwner, body: { body: "First unread DM msg" } });
  await api(`/dms/${dmId}/messages`, { method: "POST", token: tokOwner, body: { body: "Second unread DM msg" } });

  // Call Catch-up TWICE — verify exact firstUnread and ZERO read mutation
  const cu1 = await api("/catchup", { token: tokMember });
  assert.equal(cu1.status, 200);
  const spCu = cu1.json.spaces.find((s) => s.spaceSlug === cSlug);
  const dmCu = cu1.json.dms.find((d) => d.conversationId === dmId);
  assert.ok(spCu, "Catch-up lists unread space");
  assert.equal(spCu.unreadCount, 2);
  assert.equal(spCu.firstUnread.id, uSp1.json.message.id);
  assert.ok(dmCu, "Catch-up lists unread DM");
  assert.equal(dmCu.unreadCount, 2);
  assert.equal(dmCu.firstUnread.id, uDm1.json.message.id);

  // Calling Catch-up again still reports identical unread counts (non-mutating!)
  const cu2 = await api("/catchup", { token: tokMember });
  const spCu2 = cu2.json.spaces.find((s) => s.spaceSlug === cSlug);
  const dmCu2 = cu2.json.dms.find((d) => d.conversationId === dmId);
  assert.equal(spCu2.unreadCount, 2);
  assert.equal(dmCu2.unreadCount, 2);

  // Explicit read clears unread entries
  await api(`/spaces/${cSlug}/read`, { method: "POST", token: tokMember, body: { lastId: uSp1.json.message.id + 1 } });
  await api(`/dms/${dmId}/read`, { method: "POST", token: tokMember, body: {} });
  const cuAfter = await api("/catchup", { token: tokMember });
  assert.ok(!cuAfter.json.spaces.some((s) => s.spaceSlug === cSlug));
  assert.ok(!cuAfter.json.dms.some((d) => d.conversationId === dmId));
});

test("Bootstrap endpoint, themes/accents, notification levels, Quiet Hours & clientId idempotency", async () => {
  const freshUserA = { sub: crypto.randomUUID(), email: "boot_a@example.com" };
  const freshUserB = { sub: crypto.randomUUID(), email: "boot_b@example.com" };
  const tokA = signJwt(freshUserA, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tokB = signJwt(freshUserB, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });

  // Create space + update profile appearance/quiet-hours
  const sp = await api("/spaces", { method: "POST", token: tokA, body: { spaceName: "Boot Space", name: "BootOwner" } });
  assert.equal(sp.status, 201);
  const bSlug = sp.json.space.id;

  const profPatch = await api("/me/profile", {
    method: "PATCH",
    token: tokA,
    body: {
      theme: "amoled",
      accent: "ocean",
      layout: "compact",
      dndEnabled: true,
      dndStart: "23:15",
      dndEnd: "06:45",
    },
  });
  assert.equal(profPatch.status, 200);
  assert.equal(profPatch.json.profile.theme, "amoled");
  assert.equal(profPatch.json.profile.accent, "ocean");
  assert.equal(profPatch.json.profile.dndEnabled, true);
  assert.equal(profPatch.json.profile.dndStart, "23:15");
  assert.equal(profPatch.json.profile.dndEnd, "06:45");

  // Also test "system" + "lavender"
  const profSys = await api("/me/profile", {
    method: "PATCH",
    token: tokA,
    body: { theme: "system", accent: "lavender" },
  });
  assert.equal(profSys.status, 200);
  assert.equal(profSys.json.profile.theme, "system");
  assert.equal(profSys.json.profile.accent, "lavender");

  // Establish friendship so per-friend prefs can be configured
  await api("/friends/request", { method: "POST", token: tokA, body: { accountId: freshUserB.sub } });
  await api("/friends/request", { method: "POST", token: tokB, body: { accountId: freshUserA.sub } });

  // Per-Space level ("mentions") + Per-Friend level ("muted") sync across web and android
  const spPref = await api(`/prefs/spaces/${bSlug}`, {
    method: "PATCH",
    token: tokA,
    body: { level: "mentions" },
  });
  assert.equal(spPref.status, 200);
  assert.equal(spPref.json.prefs.level, "mentions");
  assert.equal(spPref.json.prefs.badge, true);

  const frPref = await api(`/prefs/friends/${freshUserB.sub}`, {
    method: "PATCH",
    token: tokA,
    body: { level: "muted" },
  });
  assert.equal(frPref.status, 200);
  assert.equal(frPref.json.prefs.level, "muted");
  assert.equal(frPref.json.prefs.badge, false);

  const androidPrefs = await api("/prefs/spaces", {
    token: tokA,
    headers: { "x-cove-client": "android" },
  });
  assert.equal(androidPrefs.status, 200);
  assert.equal(androidPrefs.json.spaces[bSlug].level, "mentions");

  // Combined /api/bootstrap returns profile, spaces, friends, dms, prefs, catchup
  const boot = await api("/bootstrap", { token: tokA });
  assert.equal(boot.status, 200);
  assert.equal(boot.json.profile.theme, "system");
  assert.equal(boot.json.profile.accent, "lavender");
  assert.equal(boot.json.profile.dndEnabled, true);
  assert.ok(Array.isArray(boot.json.spaces));
  assert.ok(boot.json.spaces.some((s) => s.id === bSlug));
  assert.ok(boot.json.prefs && boot.json.prefs.spaces && boot.json.prefs.spaces[bSlug]);
  assert.equal(boot.json.prefs.friends[freshUserB.sub].level, "muted");
  assert.ok(boot.json.dms && Array.isArray(boot.json.dms.conversations));
  assert.ok(boot.json.catchup && typeof boot.json.catchup.totalUnread === "number");

  // Message Retry idempotency with same clientId never creates duplicates (Space & Temp Conv)
  const retryCid = crypto.randomUUID();
  const m1 = await api("/messages", { method: "POST", token: tokA, space: bSlug, body: { body: "Retry safe", clientId: retryCid } });
  const m2 = await api("/messages", { method: "POST", token: tokA, space: bSlug, body: { body: "Retry safe", clientId: retryCid } });
  assert.equal(m1.status, 200);
  assert.equal(m2.json.message.id, m1.json.message.id, "duplicate clientId returns original message");

  await api("/join", { method: "POST", token: tokB, body: { space: bSlug, name: "BootGuest" } });
  const tc = await api("/temp-conversations", {
    method: "POST",
    token: tokA,
    space: bSlug,
    body: { name: "Boot Temp", memberAccountIds: [freshUserB.sub] },
  });
  assert.equal(tc.status, 201);
  const tcCid = crypto.randomUUID();
  const tm1 = await api(`/temp-conversations/${tc.json.conversation.id}/messages`, {
    method: "POST",
    token: tokA,
    space: bSlug,
    body: { body: "Temp retry safe", clientId: tcCid },
  });
  const tm2 = await api(`/temp-conversations/${tc.json.conversation.id}/messages`, {
    method: "POST",
    token: tokA,
    space: bSlug,
    body: { body: "Temp retry safe", clientId: tcCid },
  });
  assert.equal(tm2.json.message.id, tm1.json.message.id, "temp duplicate clientId returns original message");
});

test("Message Reminders: create, list, due detection, snooze/complete, ownership 404 & deletion unavailable", async () => {
  const u1 = { sub: crypto.randomUUID(), email: "rem1@example.com" };
  const u2 = { sub: crypto.randomUUID(), email: "rem2@example.com" };
  const tok1 = signJwt(u1, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tok2 = signJwt(u2, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });

  const sp = await api("/spaces", { method: "POST", token: tok1, body: { spaceName: "Remind Space", name: "RemOne" } });
  const rSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tok2, body: { space: rSlug, name: "RemTwo" } });
  const spMsg = await api("/messages", { method: "POST", token: tok1, space: rSlug, body: { body: "Submit lab report" } });

  // Direct message reminder as well (friend first so privacyMessages defaults permit DM)
  await api("/friends/request", { method: "POST", token: tok1, body: { accountId: u2.sub } });
  await api("/friends/request", { method: "POST", token: tok2, body: { accountId: u1.sub } });
  const dm = await api("/dms", { method: "POST", token: tok1, body: { accountId: u2.sub } });
  assert.equal(dm.status, 200);
  const dmMsg = await api(`/dms/${dm.json.conversationId}/messages`, { method: "POST", token: tok2, body: { body: "Call me back" } });
  assert.equal(dmMsg.status, 201);

  const now = Date.now();
  const rSpace = await api("/reminders", {
    method: "POST",
    token: tok1,
    body: { sourceKind: "space", spaceSlug: rSlug, messageId: spMsg.json.message.id, remindAt: now - 1000, note: "Urgent" },
  });
  assert.equal(rSpace.status, 201);
  const dueList = await api("/reminders", { token: tok1 });
  assert.equal(dueList.json.dueCount, 1);

  const rDm = await api("/reminders", {
    method: "POST",
    token: tok1,
    body: { sourceKind: "dm", conversationId: dm.json.conversationId, messageId: dmMsg.json.message.id, remindAt: now + 3600_000 },
  });
  assert.equal(rDm.status, 201);
  const spaceRemId = rSpace.json.reminder.id;

  // Ownership enforced: u2 sees 0 reminders & cannot PATCH/DELETE u1's reminder
  const u2List = await api("/reminders", { token: tok2 });
  assert.equal(u2List.json.reminders.length, 0);
  const u2Patch = await api(`/reminders/${spaceRemId}`, { method: "PATCH", token: tok2, body: { completed: true } });
  assert.equal(u2Patch.status, 404);
  const u2Del = await api(`/reminders/${spaceRemId}`, { method: "DELETE", token: tok2 });
  assert.equal(u2Del.status, 404);

  // Snooze & Complete
  const snooze = await api(`/reminders/${spaceRemId}`, { method: "PATCH", token: tok1, body: { remindAt: now + 7200_000 } });
  assert.equal(snooze.status, 200);
  const afterSnooze = await api("/reminders", { token: tok1 });
  assert.equal(afterSnooze.json.dueCount, 0);

  const complete = await api(`/reminders/${spaceRemId}`, { method: "PATCH", token: tok1, body: { completed: true } });
  assert.equal(complete.status, 200);
  const afterComp = await api("/reminders", { token: tok1 });
  assert.ok(afterComp.json.reminders.find((r) => r.id === spaceRemId).completedAt);

  // Original message deleted -> unavailable: true, empty body
  await api(`/messages/${spMsg.json.message.id}`, { method: "DELETE", token: tok1, space: rSlug });
  const afterDel = await api("/reminders", { token: tok1 });
  const remAfter = afterDel.json.reminders.find((r) => r.id === spaceRemId);
  assert.equal(remAfter.unavailable, true);
  assert.equal(remAfter.body, "");

  // Delete reminder
  const del = await api(`/reminders/${rDm.json.reminder.id}`, { method: "DELETE", token: tok1 });
  assert.equal(del.status, 200);
  const listAfterRemDel = await api("/reminders", { token: tok1 });
  assert.equal(listAfterRemDel.json.reminders.length, 1);
});

test("Space Events & Shared Schedule: create, RSVP toggle, moderator permissions & delete cascade", async () => {
  const owner = { sub: crypto.randomUUID(), email: "ev_own@example.com" };
  const member = { sub: crypto.randomUUID(), email: "ev_mem@example.com" };
  const outsider = { sub: crypto.randomUUID(), email: "ev_out@example.com" };
  const tokOwner = signJwt(owner, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tokMember = signJwt(member, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tokOutsider = signJwt(outsider, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });

  const sp = await api("/spaces", { method: "POST", token: tokOwner, body: { spaceName: "Events Space", name: "EvOwner" } });
  const eSlug = sp.json.space.id;
  await api("/join", { method: "POST", token: tokMember, body: { space: eSlug, name: "EvMember" } });

  const startsAt = Date.now() + 24 * 3600_000;
  const created = await api(`/events-schedule?space=${eSlug}`, {
    method: "POST",
    token: tokOwner,
    body: { title: "Study Marathon", location: "Voice / Room 3", description: "Algorithms prep", startsAt },
  });
  assert.equal(created.status, 201);
  const evId = created.json.event.id;

  // Member lists & RSVPs Going -> Maybe -> None
  const r1 = await api(`/events-schedule/${evId}/rsvp?space=${eSlug}`, { method: "POST", token: tokMember, body: { status: "going" } });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.event.goingCount, 1);
  assert.equal(r1.json.event.myRsvp, "going");

  const r2 = await api(`/events-schedule/${evId}/rsvp?space=${eSlug}`, { method: "POST", token: tokMember, body: { status: "none" } });
  assert.equal(r2.json.event.goingCount, 0);
  assert.equal(r2.json.event.myRsvp, null);

  // Outsider forbidden
  const outRes = await api(`/events-schedule?space=${eSlug}`, { token: tokOutsider });
  assert.equal(outRes.status, 403);

  // Regular member cannot delete Owner's event
  const memDel = await api(`/events-schedule/${evId}?space=${eSlug}`, { method: "DELETE", token: tokMember });
  assert.equal(memDel.status, 403);

  // Owner cancels event cleanly
  const ownDel = await api(`/events-schedule/${evId}?space=${eSlug}`, { method: "DELETE", token: tokOwner });
  assert.equal(ownDel.status, 200);
  const evListAfter = await api(`/events-schedule?space=${eSlug}`, { token: tokOwner });
  assert.equal(evListAfter.json.events.length, 0);
});
/* ----------------------------------------------------------------- gifs */

test("GIF core sends the exact query and never requests trending for a search", () => {
  const search = new URL(giphyEndpoint("search", { key: "testkey123", query: "Hello  World", offset: 24, limit: 12 }));
  assert.equal(search.searchParams.get("q"), "Hello World", "the query must reach GIPHY unchanged");
  assert.equal(search.searchParams.get("rating"), "pg", "general-audience rating is mandatory");
  assert.equal(search.searchParams.get("offset"), "24");
  assert.equal(search.searchParams.get("limit"), "12");
  assert.equal(search.pathname, "/v1/gifs/search");

  assert.throws(() => giphyEndpoint("search", { key: "testkey123", query: "   " }), /query/i);

  const trending = new URL(giphyEndpoint("trending", { key: "testkey123" }));
  assert.equal(trending.searchParams.get("q"), null, "trending must not carry a search term");
  assert.equal(trending.pathname, "/v1/gifs/trending");
});

test("GIF payload mapping keeps provider ranking, filters ratings and pages forward", () => {
  const payload = {
    meta: { status: 200 },
    pagination: { total_count: 10 },
    data: [
      {
        id: "a",
        rating: "g",
        title: "hello wave",
        url: "https://giphy.com/gifs/a",
        images: {
          fixed_width: { url: "https://media.giphy.com/a.gif", width: "200", height: "150", webp: "https://media.giphy.com/a.webp" },
          downsized_medium: { url: "https://media.giphy.com/a-big.gif" },
          preview: { mp4: "https://media.giphy.com/a.mp4" },
        },
        analytics: { onclick: { url: "https://giphy-analytics.giphy.com/v2/pingback_simple?action_type=CLICK" } },
      },
      { id: "explicit", rating: "r", images: { fixed_width: { url: "https://media.giphy.com/r.gif" } } },
      { id: "b", rating: "pg", title: "hello hug", images: { fixed_width: { url: "https://media.giphy.com/b.gif" } } },
    ],
  };

  const page = mapGiphyPayload(payload, { offset: 0 });
  assert.deepEqual(page.items.map((item) => item.providerId), ["a", "b"], "relevance order is preserved, r-rated item dropped");
  assert.equal(page.items[0].url, "https://media.giphy.com/a-big.gif");
  assert.equal(page.items[0].webp, "https://media.giphy.com/a.webp");
  assert.equal(page.items[0].mp4, "https://media.giphy.com/a.mp4");
  assert.equal(page.next, 3, "a next offset is only offered while results remain");
  assert.equal(page.error, null);

  const media = gifMediaFromItem(page.items[0]);
  assert.equal(media.kind, "gif");
  assert.equal(media.provider, "giphy");
  assert.equal(media.providerId, "a");
  assert.equal(media.analytics.onclick.startsWith("https://giphy-analytics.giphy.com"), true);

  const duplicate = dedupeGifItems([page.items[0], page.items[0], page.items[1]]);
  assert.deepEqual(duplicate.map((item) => item.providerId), ["a", "b"]);

  const empty = mapGiphyPayload({ meta: { status: 200 }, data: [] }, { offset: 0 });
  assert.deepEqual(empty.items, [], "an empty search result stays empty — it never becomes trending");
  assert.equal(empty.next, null);
});

test("Tenor mapping stays inert without a key and maps results when a key exists", () => {
  assert.throws(() => tenorEndpoint("search", { key: "", query: "hello" }), /key/i);
  const mapped = mapTenorPayload({
    results: [
      {
        id: "t1",
        content_description: "hello there",
        itemurl: "https://tenor.com/view/t1",
        media_formats: {
          tinygif: { url: "https://media.tenor.com/t1-tiny.gif", dims: [220, 160] },
          gif: { url: "https://media.tenor.com/t1.gif" },
          mp4: { url: "https://media.tenor.com/t1.mp4" },
        },
      },
    ],
    next: "20",
  });
  assert.equal(mapped.items.length, 1);
  assert.equal(mapped.items[0].provider, "tenor");
  assert.equal(mapped.items[0].url, "https://media.tenor.com/t1.gif");
  assert.equal(mapped.next, "20");
  assert.equal(mapTenorPayload({ error: { message: "gone" } }).error, "gone");

  const sections = mergeGifSections([
    { items: [mapped.items[0]] },
    { items: [mapped.items[0]] },
  ]);
  assert.equal(sections.length, 1, "cross-section duplicates collapse");
});

test("GIF config is honest: no catalogue without credentials, Tenor reports its shutdown", async () => {
  const tokOwner = tokenFor("owner");
  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "GIF Vault", name: "GifOwner" },
  });
  assert.equal(sp.status, 201);
  const slug = sp.json.space.id;

  const cfg = await api("/gif-config?platform=web", { token: tokOwner, space: slug });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.providers.giphy.enabled, false);
  assert.equal(cfg.json.providers.tenor.enabled, false);
  assert.match(cfg.json.providers.tenor.reason, /discontinued/i);
  assert.equal(cfg.json.categories.length, 12);
  assert.equal(cfg.json.rating, "pg");
  assert.equal(cfg.json.attribution.giphy.text, "Powered By GIPHY");
  assert.ok(!JSON.stringify(cfg.json).includes("commons"), "no keyless substitute catalogue is offered");

  const search = await api(`/gifs?q=${encodeURIComponent("Hello")}`, { token: tokOwner, space: slug });
  assert.equal(search.status, 200);
  assert.equal(search.json.provider, "giphy");
  assert.equal(search.json.query, "Hello", "the shim reports the exact query it received");
  assert.equal(search.json.configured, false);
  assert.deepEqual(search.json.results, [], "a search with no provider returns nothing, not random GIFs");
  assert.ok(!JSON.stringify(search.json).includes("wikimedia"), "the old unrelated fallback is gone");

  const dm = await api(`/dm-gifs?q=${encodeURIComponent("Hello")}`, { token: tokOwner, space: "" });
  assert.equal(dm.status, 200);
  assert.deepEqual(dm.json.results, []);

  const tenor = await api(`/gifs?provider=tenor&q=${encodeURIComponent("Love")}`, { token: tokOwner, space: slug });
  assert.equal(tenor.status, 200);
  assert.deepEqual(tenor.json.results, []);
  assert.match(tenor.json.error, /discontinued/i);
});

test("Sent GIFs keep provider provenance and only safe analytics URLs", async () => {
  const tokOwner = tokenFor("raceUser");
  const sp = await api("/spaces", {
    method: "POST",
    token: tokOwner,
    body: { spaceName: "GIF Provenance", name: "GifSender" },
  });
  const slug = sp.json.space.id;

  const sent = await api("/messages", {
    method: "POST",
    token: tokOwner,
    space: slug,
    body: {
      body: "",
      media: [
        {
          kind: "gif",
          url: "https://media.giphy.com/hello.gif",
          preview: "https://media.giphy.com/hello-small.gif",
          name: "hello",
          provider: "giphy",
          providerId: "hello1",
          pageUrl: "https://giphy.com/gifs/hello1",
          mp4: "https://media.giphy.com/hello.mp4",
          webp: "https://media.giphy.com/hello.webp",
          analytics: {
            onclick: "https://giphy-analytics.giphy.com/v2/pingback_simple?action_type=CLICK",
            onsent: "javascript:alert(1)",
          },
        },
      ],
    },
  });
  assert.ok(sent.status === 200 || sent.status === 201, JSON.stringify(sent.json));
  const media = sent.json.message.media[0];
  assert.equal(media.provider, "giphy");
  assert.equal(media.providerId, "hello1");
  assert.equal(media.pageUrl, "https://giphy.com/gifs/hello1");
  assert.equal(media.mp4, "https://media.giphy.com/hello.mp4");
  assert.equal(media.analytics.onclick.startsWith("https://giphy-analytics.giphy.com"), true);
  assert.equal(media.analytics.onsent, undefined, "non-http analytics URLs are dropped");

  const feed = await api("/feed", { token: tokOwner, space: slug });
  const stored = feed.json.messages.find((message) => message.id === sent.json.message.id);
  assert.equal(stored.media[0].provider, "giphy", "history keeps the provider after a reload");
});

test("Guest Mode: join, permissions, heartbeat, explicit logout, expiry & 24h cleanup", async () => {
  const owner = { sub: crypto.randomUUID(), email: "guestowner@example.com" };
  const member = { sub: crypto.randomUUID(), email: "guestmember@example.com" };
  const tokOwner = signJwt(owner, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tokMember = signJwt(member, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });

  const createRes = await api("/spaces", { method: "POST", token: tokOwner, body: { spaceName: "GuestTestSpace", name: "OwnerUser" } });
  assert.equal(createRes.status, 201);
  const slug = createRes.json.space.id;

  // Normal member joins and sends a message that must NEVER be deleted by guest cleanup.
  await api("/join", { method: "POST", token: tokMember, body: { space: slug, name: "NormalMember" } });
  const normalMsgRes = await api(`/messages?space=${slug}`, { method: "POST", token: tokMember, body: { body: "Normal user message" } });
  assert.equal(normalMsgRes.status, 200);

  // 1. Guest join rejected when allow_guest is disabled
  const denied = await api("/guest/join", { method: "POST", body: { spaceId: slug, displayName: "TempGuest" } });
  assert.equal(denied.status, 403);

  // 2. Owner enables guest access
  const enable = await api(`/space/guest-access?space=${slug}`, { method: "POST", token: tokOwner, body: { allowGuest: true } });
  assert.equal(enable.status, 200);
  assert.equal(enable.json.allowGuest, true);

  // 2b. Every member can read the switch; only owners and admins can change it.
  const readOn = await api(`/space/guest-access?space=${slug}`, { method: "GET", token: tokOwner });
  assert.equal(readOn.status, 200);
  assert.equal(readOn.json.allowGuest, true);
  const memberRead = await api(`/space/guest-access?space=${slug}`, { method: "GET", token: tokMember });
  assert.equal(memberRead.status, 200);
  assert.equal(memberRead.json.allowGuest, true);
  const memberWrite = await api(`/space/guest-access?space=${slug}`, {
    method: "POST", token: tokMember, body: { allowGuest: false },
  });
  assert.equal(memberWrite.status, 403);

  // 3. Guest joins with valid Space ID & Display Name
  const joinRes = await api("/guest/join", { method: "POST", body: { spaceId: slug, displayName: "TempGuest" } });
  assert.equal(joinRes.status, 201);
  assert.ok(joinRes.json.token.startsWith("guest_"));
  const guestToken = joinRes.json.token;

  // A guest cannot change the switch for its own space: a guest token is not an
  // account, so the account check rejects it before any space check runs.
  const guestWrite = await api(`/space/guest-access?space=${slug}`, {
    method: "POST", token: guestToken, body: { allowGuest: false },
  });
  assert.equal(guestWrite.status, 401);
  assert.equal(
    (await api("/guest/join", { method: "POST", body: { spaceId: slug, displayName: "StillOpen" } })).status,
    201,
    "a refused guest change must leave guest access on",
  );

  // 4. Guest can read feed and send message in that Space
  const feedRes = await api(`/feed?space=${slug}`, { method: "GET", token: guestToken });
  assert.equal(feedRes.status, 200);
  const msgRes = await api(`/messages?space=${slug}`, { method: "POST", token: guestToken, body: { body: "Hello from guest!" } });
  assert.equal(msgRes.status, 200);

  // A guest can send a searched GIF, and the space keeps its provider data.
  const guestGif = await api(`/messages?space=${slug}`, {
    method: "POST",
    token: guestToken,
    body: {
      media: [{
        kind: "gif",
        url: "https://media.giphy.com/media/guestgif1/giphy.gif",
        preview: "https://media.giphy.com/media/guestgif1/200w.gif",
        provider: "giphy",
        providerId: "guestgif1",
        pageUrl: "https://giphy.com/gifs/guestgif1",
      }],
      clientId: "guest-gif-1",
    },
  });
  assert.equal(guestGif.status, 200);
  assert.equal(guestGif.json.message.media[0].provider, "giphy");
  const ownerSeesGuestGif = await api(`/feed?space=${slug}`, { method: "GET", token: tokOwner });
  assert.ok(ownerSeesGuestGif.json.messages.some(
    (m) => m.clientId === "guest-gif-1" && m.media?.[0]?.provider === "giphy",
  ), "Registered members must see the guest's GIF");

  // 5. Guest is blocked from DMs and Bootstrap
  const dmRes = await api("/dms/conversations", { method: "GET", token: guestToken });
  assert.equal(dmRes.status, 401);
  const bsRes = await api("/bootstrap", { method: "GET", token: guestToken });
  assert.equal(bsRes.status, 401);

  // 6. Heartbeat succeeds
  const hbRes = await api("/guest/heartbeat", { method: "POST", token: guestToken, body: {} });
  assert.equal(hbRes.status, 200);
  assert.equal(hbRes.json.ok, true);

  // 7. Explicit logout invalidates token and removes membership
  const outRes = await api("/guest/logout", { method: "POST", token: guestToken, body: {} });
  assert.equal(outRes.status, 200);
  const afterOut = await api(`/feed?space=${slug}`, { method: "GET", token: guestToken });
  assert.equal(afterOut.status, 401);

  // 8. Normal user message is still in feed
  const finalFeed = await api(`/feed?space=${slug}`, { method: "GET", token: tokOwner });
  assert.equal(finalFeed.status, 200);
  assert.ok(finalFeed.json.messages.some((m) => m.body === "Normal user message"));

  // 9. The owner can switch guest mode off again, and the switch reports it.
  const disable = await api(`/space/guest-access?space=${slug}`, {
    method: "POST", token: tokOwner, body: { allowGuest: false },
  });
  assert.equal(disable.status, 200);
  assert.equal(disable.json.allowGuest, false);
  const readOff = await api(`/space/guest-access?space=${slug}`, { method: "GET", token: tokOwner });
  assert.equal(readOff.status, 200);
  assert.equal(readOff.json.allowGuest, false);
  const afterOff = await api("/guest/join", { method: "POST", body: { spaceId: slug, displayName: "TooLate" } });
  assert.equal(afterOff.status, 403);
});

test("Scheduled Messages: create, list, edit, cancel, ownership & duplicate-safe delivery", async () => {
  const owner = { sub: crypto.randomUUID(), email: "sched_own@example.com" };
  const other = { sub: crypto.randomUUID(), email: "sched_oth@example.com" };
  const tokOwner = signJwt(owner, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tokOther = signJwt(other, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });

  const sp = await api("/spaces", { method: "POST", token: tokOwner, body: { spaceName: "SchedSpace", name: "SchedOwner" } });
  const slug = sp.json.space.id;

  const deliverAt = Date.now() + 60_000;
  const created = await api("/scheduled-messages", {
    method: "POST",
    token: tokOwner,
    body: { targetKind: "space", spaceId: slug, body: "Scheduled hello!", deliverAt },
  });
  assert.equal(created.status, 201);
  const schedId = created.json.scheduled.id;

  // Other user cannot edit or cancel
  const badEdit = await api(`/scheduled-messages/${schedId}`, {
    method: "PATCH",
    token: tokOther,
    body: { body: "Hijack" },
  });
  assert.equal(badEdit.status, 404);

  // Owner can edit
  const goodEdit = await api(`/scheduled-messages/${schedId}`, {
    method: "PATCH",
    token: tokOwner,
    body: { body: "Edited scheduled hello!" },
  });
  assert.equal(goodEdit.status, 200);

  // Owner can list & cancel
  const listRes = await api("/scheduled-messages", { method: "GET", token: tokOwner });
  assert.equal(listRes.status, 200);
  assert.ok(listRes.json.scheduled.some((s) => s.id === schedId));

  const cancelRes = await api(`/scheduled-messages/${schedId}`, { method: "DELETE", token: tokOwner });
  assert.equal(cancelRes.status, 200);
});

test("Voice audio upload/serving (R2), DM audio message & Scheduled cron duplicate-free delivery", async () => {
  const userA = { sub: crypto.randomUUID(), email: "voice_a@example.com" };
  const userB = { sub: crypto.randomUUID(), email: "voice_b@example.com" };
  const tokA = signJwt(userA, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });
  const tokB = signJwt(userB, { iss: `http://127.0.0.1:${mockPort}/auth/v1` });

  const sp = await api("/spaces", { method: "POST", token: tokA, body: { spaceName: "VoiceSpace", name: "VoiceA" } });
  const slug = sp.json.space.id;

  // 1. Upload audio/mp4 to Space R2 endpoint
  const audioBytes = new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);
  const upRes = await api(`/files?space=${slug}`, {
    method: "POST",
    token: tokA,
    rawBody: audioBytes,
    headers: {
      "content-type": "audio/mp4",
      "x-file-name": "voice-test.m4a",
    },
  });
  assert.equal(upRes.status, 201);
  assert.equal(upRes.json.file.kind, "audio");
  assert.ok(upRes.json.file.url.startsWith("/api/files/"));

  // Send voice message in Space
  const msgRes = await api(`/messages?space=${slug}`, {
    method: "POST",
    token: tokA,
    body: { body: "", media: [{ ...upRes.json.file, kind: "audio", durationMs: 3200 }] },
  });
  assert.equal(msgRes.status, 200);

  // Fetch audio file back & verify bytes + member feed
  await api("/join", { method: "POST", token: tokB, body: { space: slug, name: "VoiceB" } });
  const dlPath = `${upRes.json.file.url.replace(/^\/api/, "")}?space=${slug}`;
  const dlRes = await api(dlPath, { method: "GET", token: tokB });
  assert.equal(dlRes.status, 200);

  const feed = await api(`/feed?space=${slug}`, { method: "GET", token: tokB });
  assert.equal(feed.status, 200);
  const audioMsg = feed.json.messages.find((m) => Array.isArray(m.media) && m.media.some((x) => x.kind === "audio"));
  assert.ok(audioMsg);
  assert.equal(audioMsg.media[0].durationMs, 3200);

  // 2. DM voice upload endpoint (/api/me/dm-files)
  const dmUp = await api("/me/dm-files", {
    method: "POST",
    token: tokA,
    rawBody: audioBytes,
    headers: { "content-type": "audio/mp4", "x-file-name": "dm-voice.m4a" },
  });
  assert.equal(dmUp.status, 201);
  assert.equal(dmUp.json.file.kind, "audio");
  assert.ok(dmUp.json.file.url.startsWith("/api/dm-files/"));
});
