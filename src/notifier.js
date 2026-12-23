import express from 'express';
import { HttpError } from './http-error.js';
import { mayStillGoLive } from './platforms/index.js';
import { createServerKeys, isPushEndpoint, isPushKeyPair, sendPush } from './push.js';

const MINUTE = 60_000;
// Problems from one outage arrive together, so they are gathered into one notification.
const GATHER_MS = 20_000;
const DOWNTIME_MS = 10 * MINUTE;
const LISTED = 3;
const MAX_ERROR = 200;
const PLATFORM_NAMES = { instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', tiktok: 'TikTok' };

const shorten = (text, max) => (text.length > max ? `${text.slice(0, max - 3)}...` : text);

function duration(ms) {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 90) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

export function problemMessage(targets) {
  if (targets.length === 1) {
    const [target] = targets;
    const platform = PLATFORM_NAMES[target.platform];
    const title = mayStillGoLive(target)
      ? `Airslot can't check a ${platform} post`
      : target.status === 'missed' ? `${platform} post missed its time` : `${platform} post failed`;
    return { title, body: `${shorten(target.original_name, 60)}, ${target.account_name}. ${shorten(target.error, MAX_ERROR)}` };
  }
  const lines = targets.slice(0, LISTED).map((target) => `${PLATFORM_NAMES[target.platform]}: ${shorten(target.original_name, 60)}`);
  if (targets.length > LISTED) lines.push(`and ${targets.length - LISTED} more`);
  return { title: `${targets.length} posts need attention`, body: lines.join('\n') };
}

export function createNotifier({ config, store, vault, now = Date.now, log = console }) {
  const gathered = new Map();
  let timer = null;

  // Browsers tie their permission to this key, so it is made once and kept.
  function loadKeys() {
    const saved = store.getMeta('push_keys');
    if (saved) return JSON.parse(vault.open(saved));
    const fresh = createServerKeys();
    store.setMeta('push_keys', vault.seal(JSON.stringify(fresh)));
    return fresh;
  }
  const keys = loadKeys();

  async function send(userId, message) {
    let sent = 0;
    await Promise.all(store.listPushSubscriptions(userId).map(async (subscription) => {
      try {
        const { result, status } = await sendPush(subscription, message, { keys, subject: config.baseUrl, now, fetch: config.push.fetch });
        if (result === 'sent') sent += 1;
        else if (result === 'gone') store.deletePushSubscription(subscription.endpoint);
        else log.error(`[push] ${new URL(subscription.endpoint).hostname} answered ${status}`);
      } catch (err) {
        log.error(`[push] ${new URL(subscription.endpoint).hostname}: ${err.message}`);
      }
    }));
    return sent;
  }

  async function flush() {
    clearTimeout(timer);
    timer = null;
    const batch = [...gathered];
    gathered.clear();
    for (const [userId, targets] of batch) await send(userId, problemMessage(targets));
  }

  return {
    flush,
    onProblem(target) {
      gathered.set(target.owner_id, [...(gathered.get(target.owner_id) ?? []), target]);
      timer ??= setTimeout(() => flush().catch((err) => log.error(err)), GATHER_MS).unref();
    },

    // Nothing can be sent while the server is off, so admins hear about it once it is back.
    async reportDowntime() {
      const lastSeen = Number(store.getMeta('last_seen'));
      const off = now() - lastSeen;
      if (!lastSeen || off < DOWNTIME_MS) return;
      const message = { title: 'Airslot was off', body: `It was off for about ${duration(off)} and is running again. Check the Schedule page for missed posts.` };
      for (const id of store.listAdminIds()) await send(id, message);
    },

    register(app) {
      const json = express.json({ limit: '16kb' });

      app.get('/api/push', (req, res) => {
        res.json({ publicKey: keys.publicKey });
      });

      app.post('/api/push/subscriptions', json, (req, res) => {
        const { endpoint, keys: given } = req.body ?? {};
        if (typeof endpoint !== 'string' || endpoint.length > 2000 || !isPushEndpoint(endpoint)) {
          throw new HttpError(422, "This browser's notification service isn't supported. Try Chrome, Edge, Firefox, or Safari.");
        }
        if (!isPushKeyPair(given?.p256dh, given?.auth)) throw new HttpError(422, 'The browser sent an incomplete subscription. Try again.');
        store.savePushSubscription({ endpoint, sessionHash: req.sessionHash, p256dh: given.p256dh, auth: given.auth });
        res.status(201).json({ ok: true });
      });

      app.delete('/api/push/subscriptions', json, (req, res) => {
        store.deletePushSubscription(String(req.body?.endpoint), req.user.id);
        res.status(204).end();
      });

      app.post('/api/push/test', async (req, res) => {
        const sent = await send(req.user.id, { title: 'Airslot notifications work', body: 'You get one like this when a post fails or misses its time.' });
        if (sent === 0) throw new HttpError(502, "The notification couldn't be sent. Turn notifications off and on again on this page.");
        res.json({ sent });
      });
    },
  };
}
