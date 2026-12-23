import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import test from 'node:test';
import { hashToken } from '../src/auth.js';
import { problemMessage } from '../src/notifier.js';
import { createServerKeys, encryptPush, isPushEndpoint, vapidHeader } from '../src/push.js';
import { HOUR, MINUTE, sampleVideo, startHarness } from './helpers.js';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/browser-1';

// What a browser does with a subscription: holds the private key and opens what arrives.
function fakeBrowser(endpoint = ENDPOINT) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    body: { endpoint, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } },
    open(message) {
      const salt = message.subarray(0, 16);
      const sender = message.subarray(21, 86);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]);
      const secret = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(sender), auth, info, 32));
      const key = Buffer.from(hkdfSync('sha256', secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
      const nonce = Buffer.from(hkdfSync('sha256', secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
      const decipher = createDecipheriv('aes-128-gcm', key, nonce);
      decipher.setAuthTag(message.subarray(-16));
      const plain = Buffer.concat([decipher.update(message.subarray(86, -16)), decipher.final()]);
      assert.equal(plain.at(-1), 2);
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
}

async function withPush(run) {
  const sent = [];
  const answer = { status: 201 };
  const h = await startHarness({
    configure: (config) => {
      config.push.fetch = async (url, init) => {
        sent.push({ url, ...init });
        return { status: answer.status };
      };
    },
  });
  try {
    await run(h, { sent, answer });
  } finally {
    await h.close();
  }
}

const subscribe = (h, browser, as) => h.api('/api/push/subscriptions', { as, method: 'POST', body: browser.body });

test('the message is encrypted exactly like the example in RFC 8291', () => {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
  const message = encryptPush('When I grow up, I want to be a watermelon', {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  }, { ecdh, salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url') });
  assert.equal(message.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the server signs each message for the push service it goes to', () => {
  const keys = createServerKeys();
  const header = vapidHeader(ENDPOINT, keys, 'https://airslot.example', Date.UTC(2030, 0, 1));
  const [, token, key] = header.match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(key, keys.publicKey);
  const [head, claims, signature] = token.split('.');
  const point = Buffer.from(key, 'base64url');
  const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), { aud: 'https://fcm.googleapis.com', exp: Date.UTC(2030, 0, 1) / 1000 + 12 * 3600, sub: 'https://airslot.example' });
});

test('only the push services of browser makers are ever contacted', () => {
  for (const good of [ENDPOINT, 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-sg2p.notify.windows.com/w/?token=x']) {
    assert.ok(isPushEndpoint(good), good);
  }
  for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://10.0.0.5/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'nonsense']) {
    assert.ok(!isPushEndpoint(bad), bad);
  }
});

test('a failed post reaches the browser that turned notifications on, and only that person', () => withPush(async (h, { sent }) => {
  const browser = fakeBrowser();
  assert.equal((await subscribe(h, browser)).status, 201);
  const other = await h.addUser('someone-else');
  await subscribe(h, fakeBrowser('https://fcm.googleapis.com/fcm/send/other'), other.cookie);

  h.mock.state.tokens.delete('ig-page-token');
  await h.schedule({ platform: 'instagram', at: h.clock.at + 5 * MINUTE });
  await h.settle();
  await h.notifier.flush();

  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, ENDPOINT);
  const message = browser.open(sent[0].body);
  assert.equal(message.title, 'Instagram post failed');
  assert.match(message.body, /^klip\.mp4, @akun_uji\. Access to this account has expired/);
}));

test('several posts missed in one outage arrive as one notification', () => withPush(async (h, { sent }) => {
  const browser = fakeBrowser();
  await subscribe(h, browser);
  const { data } = await h.upload(sampleVideo());
  for (let i = 0; i < 4; i += 1) await h.schedule({ platform: 'instagram', at: h.clock.at + HOUR + i * MINUTE, video: data.video });
  h.clock.at += 5 * HOUR;
  await h.settle();
  await h.notifier.flush();
  assert.equal(sent.length, 1);
  assert.deepEqual(browser.open(sent[0].body), { title: '4 posts need attention', body: 'Instagram: klip.mp4\nInstagram: klip.mp4\nInstagram: klip.mp4\nand 1 more' });
}));

test('logging out stops notifications, and an address the browser dropped is forgotten', () => withPush(async (h, { sent, answer }) => {
  await subscribe(h, fakeBrowser());
  answer.status = 410;
  assert.equal((await h.api('/api/push/test', { method: 'POST' })).status, 502);
  assert.equal(h.store.listPushSubscriptions(h.ownerId).length, 0);

  answer.status = 201;
  await subscribe(h, fakeBrowser());
  assert.equal((await h.api('/api/push/test', { method: 'POST' })).status, 200);
  h.store.deleteSession(hashToken(h.ownerCookie.split('=')[1]));
  assert.equal(h.store.listPushSubscriptions(h.ownerId).length, 0);
  assert.equal(sent.length, 2);
}));

test('an address or key that is not a browser subscription is refused', () => withPush(async (h) => {
  const inside = fakeBrowser('https://127.0.0.1/steal');
  assert.equal((await subscribe(h, inside)).status, 422);
  const broken = fakeBrowser();
  broken.body.keys.p256dh = randomBytes(65).toString('base64url');
  assert.equal((await subscribe(h, broken)).status, 422);
  assert.equal((await subscribe(h, fakeBrowser(), null)).status, 401);
}));

test('nobody can turn off someone else\'s notifications', () => withPush(async (h) => {
  await subscribe(h, fakeBrowser());
  const other = await h.addUser('meddler');
  await h.api('/api/push/subscriptions', { as: other.cookie, method: 'DELETE', body: { endpoint: ENDPOINT } });
  assert.equal(h.store.listPushSubscriptions(h.ownerId).length, 1);
  await h.api('/api/push/subscriptions', { method: 'DELETE', body: { endpoint: ENDPOINT } });
  assert.equal(h.store.listPushSubscriptions(h.ownerId).length, 0);
}));

test('an admin hears that the server was off, but not about an ordinary restart', () => withPush(async (h, { sent }) => {
  const browser = fakeBrowser();
  await subscribe(h, browser);
  await h.settle();
  h.clock.at += 2 * MINUTE;
  await h.notifier.reportDowntime();
  assert.equal(sent.length, 0);
  h.clock.at += 23 * HOUR;
  await h.notifier.reportDowntime();
  assert.equal(browser.open(sent[0].body).title, 'Airslot was off');
  assert.match(browser.open(sent[0].body).body, /about 23 hours/);
}));

test('the notification says when a post may still go live', () => {
  const target = { platform: 'facebook', status: 'failed', stage: { failedFrom: 'handed_off' }, original_name: 'a.mp4', account_name: 'Page', error: 'Expired.' };
  assert.equal(problemMessage([target]).title, "Airslot can't check a Facebook post");
});

test('the service worker is served at the top, where it covers the whole app', () => withPush(async (h) => {
  const res = await h.fetch('/sw.js', { as: null });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const page = await (await h.fetch('/', { as: null })).text();
  const manifest = await h.fetch(page.match(/rel="manifest" href="([^"]+)"/)[1], { as: null });
  assert.equal(manifest.status, 200);
  assert.equal((await manifest.json()).display, 'standalone');
}));
