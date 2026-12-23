import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';

const CURVE = 'prime256v1';
const RECORD_SIZE = 4096;
const MAX_TEXT_BYTES = 3000;
const TOKEN_SECONDS = 12 * 3600;
const TTL_SECONDS = 24 * 3600;
const SEND_TIMEOUT_MS = 20_000;

// The address comes from the browser, so only the browser makers' own push services are ever contacted.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

const fromBase64Url = (text) => Buffer.from(text, 'base64url');

export function isPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

// A point off the curve makes every later send fail, so a subscription is checked when it arrives.
export function isPushKeyPair(p256dh, auth) {
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return false;
  if (fromBase64Url(auth).length !== 16 || fromBase64Url(p256dh).length !== 65) return false;
  try {
    const probe = createECDH(CURVE);
    probe.generateKeys();
    probe.computeSecret(fromBase64Url(p256dh));
    return true;
  } catch {
    return false;
  }
}

export function createServerKeys() {
  const ecdh = createECDH(CURVE);
  ecdh.generateKeys();
  // Leading zeros are dropped by Node, and the key format needs all 32 bytes.
  const secret = Buffer.concat([Buffer.alloc(32), ecdh.getPrivateKey()]).subarray(-32);
  return { publicKey: ecdh.getPublicKey('base64url'), privateKey: secret.toString('base64url') };
}

// RFC 8291: only the browser that subscribed can read the message, not the push service carrying it.
export function encryptPush(text, { p256dh, auth }, { ecdh = null, salt = randomBytes(16) } = {}) {
  const local = ecdh ?? createECDH(CURVE);
  if (!ecdh) local.generateKeys();
  const receiver = fromBase64Url(p256dh);
  const sender = local.getPublicKey();
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), receiver, sender]);
  const secret = Buffer.from(hkdfSync('sha256', local.computeSecret(receiver), fromBase64Url(auth), keyInfo, 32));
  const key = Buffer.from(hkdfSync('sha256', secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  // The byte 2 marks the end of the last record.
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(sender.length, 20);
  return Buffer.concat([header, sender, body]);
}

// RFC 8292: a short-lived signature that tells the push service this server is the one the browser agreed to.
export function vapidHeader(endpoint, { publicKey, privateKey }, subject, nowMs) {
  const point = fromBase64Url(publicKey);
  const key = createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: privateKey, x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
  });
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + TOKEN_SECONDS, sub: subject };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${unsigned}.${signature}, k=${publicKey}`;
}

// Resolves with 'sent', 'gone' when the browser no longer listens there, or 'failed'.
export async function sendPush(subscription, message, { keys, subject, now, fetch = globalThis.fetch }) {
  const text = Buffer.from(JSON.stringify(message));
  if (text.length > MAX_TEXT_BYTES) throw new Error('The notification is too long.');
  const res = await fetch(subscription.endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    headers: {
      Authorization: vapidHeader(subscription.endpoint, keys, subject, now()),
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(TTL_SECONDS),
      Urgency: 'high',
    },
    body: encryptPush(text, subscription),
  });
  if (res.status === 404 || res.status === 410) return { result: 'gone', status: res.status };
  return { result: res.status >= 200 && res.status < 300 ? 'sent' : 'failed', status: res.status };
}
