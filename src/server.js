import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { registerAdmin } from './admin.js';
import { createAuth } from './auth.js';
import { registerCovers } from './covers.js';
import { HttpError } from './http-error.js';
import { accountLimitFor, storageLimitFor } from './limits.js';
import { registerOAuth } from './oauth.js';
import { AuthError, PermanentError } from './platforms/http.js';
import { DAILY_LIMITS, mayStillGoLive, SHARED_YOUTUBE_UPLOADS_PER_DAY } from './platforms/index.js';
import { publicSite } from './site.js';
import { ACTIVE_STATUSES, coverFile, videoFiles } from './store.js';
import { clearAbandonedUploads, registerUploads } from './uploads.js';
import { checkText, checkVideo } from './video-check.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY_MS = 24 * 3_600_000;
const MIN_LEAD_MS = 60_000;
// How long a post being changed is kept from the scheduler, in case the server stops in the middle.
const EDIT_LEASE_MS = 10 * 60_000;
const BUSY = 'The video is being processed. Try again in a moment.';
const PLATFORM_NAMES = { instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', tiktok: 'TikTok' };

function hostGuard(config) {
  return (req, res, next) => {
    const allowed = new Set([new URL(config.baseUrl).host, `localhost:${config.port}`, `127.0.0.1:${config.port}`]);
    if (!allowed.has(req.headers.host)) return res.status(403).type('text').send('Unrecognized host.');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const { origin } = req.headers;
      let originHost = null;
      try {
        originHost = origin ? new URL(origin).host : null;
      } catch {
        originHost = 'invalid';
      }
      const crossSite = origin ? !allowed.has(originHost) : req.headers['sec-fetch-site'] === 'cross-site';
      if (crossSite) return res.status(403).json({ error: 'Requests from other sites are not allowed.' });
    }
    next();
  };
}

function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'",
  });
  next();
}

// Imports inside app.js are relative, so they follow the same versioned address without being rewritten.
function versionedAssets(dir) {
  const hash = createHash('sha256');
  for (const name of readdirSync(dir).sort()) hash.update(name).update(readFileSync(path.join(dir, name)));
  const prefix = `/v/${hash.digest('hex').slice(0, 12)}`;
  const page = readFileSync(path.join(dir, 'index.html'), 'utf8')
    .replace('href="/styles.css"', `href="${prefix}/styles.css"`)
    .replace('src="/app.js"', `src="${prefix}/app.js"`)
    .replace('href="/manifest.webmanifest"', `href="${prefix}/manifest.webmanifest"`)
    .replaceAll('href="/icon.png"', `href="${prefix}/icon.png"`)
    .replace('src="/icon.png"', `src="${prefix}/icon.png"`);
  return { dir, prefix, page };
}

// Still at the caption or time from before the last edit, because its platform refused the change.
function isBehind(target, post, nowMs) {
  if (post.publish_at <= nowMs || !(ACTIVE_STATUSES.includes(target.status) || mayStillGoLive(target))) return false;
  return target.publish_at !== post.publish_at || (!target.own_caption && target.caption !== post.caption);
}

function targetView(target) {
  return {
    id: target.id,
    platform: target.platform,
    accountName: target.account_name,
    status: target.status,
    publishAt: target.publish_at,
    error: target.error,
    attempts: target.attempts,
    nextRunAt: target.next_run_at,
    remoteUrl: target.remote_url,
    coverNote: target.stage.coverNote ?? null,
    mayStillGoLive: mayStillGoLive(target),
    accountId: target.account_id,
    // TikTok drafts arrive without a caption, so the schedule offers it for copying.
    ...(target.platform === 'tiktok' ? { caption: target.caption } : {}),
    ...(target.platform === 'youtube' ? { title: target.title } : {}),
  };
}

// A post can change until its time is close or any part of it has gone live.
function postIsEditable(post, targets, nowMs) {
  return post.publish_at >= nowMs + MIN_LEAD_MS && !targets.some((target) => target.status === 'published');
}

export function createApp({ config, store, scheduler, platforms, notifier, now = Date.now }) {
  const app = express();
  const videosDir = path.join(config.dataDir, 'videos');
  mkdirSync(videosDir, { recursive: true });

  const flashes = new Map();
  const auth = createAuth({ config, store, now });

  function removeVideoFiles(video) {
    for (const file of videoFiles(video)) rmSync(path.join(videosDir, file), { force: true });
  }

  function removePost(id) {
    const orphan = store.deletePost(id);
    if (orphan) removeVideoFiles(orphan);
  }

  app.disable('x-powered-by');
  app.use(publicSite(config));
  app.use(hostGuard(config));
  app.use(securityHeaders);
  app.use(auth.attachUser);

  // Cloudflare makes browsers keep scripts and stylesheets for 4 hours whatever the app asks, but it leaves
  // HTML alone. So the page always comes fresh and points at files whose address changes with their content.
  const assets = versionedAssets(path.join(ROOT, 'public'));
  app.get(['/', '/index.html'], (req, res) => {
    res.set('Cache-Control', 'no-cache').type('html').send(assets.page);
  });
  // Notifications need these two at a fixed address: a service worker only covers pages below its own.
  for (const name of ['sw.js', 'icon.png']) {
    app.get(`/${name}`, (req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(name, { root: assets.dir, cacheControl: false });
    });
  }
  app.use(assets.prefix, express.static(assets.dir, { index: false, maxAge: '1y', immutable: true }));
  app.use('/fonts', express.static(path.join(ROOT, 'node_modules/@fontsource-variable/plus-jakarta-sans/files'), { maxAge: '30d', immutable: true }));

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  auth.register(app);
  registerOAuth(app, {
    config,
    store,
    now,
    stylesheet: `${assets.prefix}/styles.css`,
    setFlash: (userId, value) => flashes.set(userId, value),
  });

  // Everything below belongs to whoever is logged in, and every lookup is limited to that person.
  app.use('/api', auth.requireUser);

  notifier.register(app);
  registerAdmin(app, { config, store, requireAdmin: auth.requireAdmin, videosDir });
  clearAbandonedUploads(videosDir);
  registerUploads(app, { config, store, videosDir, now });

  app.get('/api/state', (req, res) => {
    const pending = flashes.get(req.user.id) ?? null;
    flashes.delete(req.user.id);
    res.json({
      demo: config.demo,
      baseUrl: config.baseUrl,
      siteHost: config.site.host,
      user: { id: req.user.id, username: req.user.username, isAdmin: Boolean(req.user.is_admin) },
      accounts: store.listAccounts(req.user.id),
      accountLimit: accountLimitFor(config, req.user),
      connect: {
        meta: Boolean(config.meta.appId && config.meta.appSecret),
        google: Boolean(config.google.clientId && config.google.clientSecret),
        tiktok: Boolean(config.tiktok.clientKey && config.tiktok.clientSecret),
      },
      tiktokApproved: config.tiktok.approved,
      storage: {
        usedBytes: store.usedBytes(req.user.id),
        limitBytes: storageLimitFor(config, req.user),
      },
      retentionDays: config.retention.postMs / DAY_MS,
      igLeadMinutes: config.schedule.igLeadMs / 60_000,
      flash: pending,
    });
  });

  app.delete('/api/accounts/:id', (req, res) => {
    const account = store.getAccountFor(req.user.id, req.params.id);
    if (!account) throw new HttpError(404, 'Account not found.');
    const active = store.countActiveTargets(account.id);
    if (active > 0) throw new HttpError(409, `This account still has ${active} active ${active === 1 ? 'post' : 'posts'}. Cancel ${active === 1 ? 'it' : 'them'} first.`);
    store.deleteAccount(account.id);
    // Posts that only went to this account are gone from the schedule, so their videos shouldn't use up storage.
    for (const postId of store.emptyPostIds(req.user.id)) removePost(postId);
    res.status(204).end();
  });

  // The browser has to ask every time, or the next person logged in on it could be handed a cached copy.
  function sendOwnFile(res, fileName) {
    res.set('Cache-Control', 'private, no-cache');
    res.sendFile(fileName, { root: videosDir, cacheControl: false });
  }

  app.get('/api/videos/:id/file', (req, res) => {
    const video = store.getVideoFor(req.user.id, req.params.id);
    if (!video) throw new HttpError(404, 'Video not found.');
    sendOwnFile(res, video.file_name);
  });

  // The schedule shows the chosen cover when there is one.
  app.get('/api/videos/:id/thumb', (req, res) => {
    const video = store.getVideoFor(req.user.id, req.params.id);
    if (!video?.has_thumb && !video?.has_cover) throw new HttpError(404, 'Thumbnail not found.');
    sendOwnFile(res, video.has_cover ? coverFile(video.id) : `${video.id}.jpg`);
  });

  registerCovers(app, { config, store, videosDir, sendOwnFile });

  // TikTok fetches the video itself, from a link that only works while that send is under way.
  app.get('/media/:file', (req, res) => {
    const token = req.params.file.match(/^([A-Za-z0-9_-]{32}).mp4$/)?.[1];
    const video = token ? store.videoForOpenMediaLink(token) : null;
    if (!video) return res.status(404).type('text').send('Not found.');
    store.markMediaFetched(token);
    res.set('Cache-Control', 'no-store');
    res.sendFile(video.file_name, { root: videosDir, cacheControl: false });
  });

  // How many of a platform's daily allowance are taken around a time. TikTok counts what waits in the inbox.
  function usedAround(accountId, platform, at, excludePostId) {
    if (platform === 'tiktok') return store.countTikTokWaiting(accountId, at);
    return store.countNear(accountId, at, DAY_MS, excludePostId);
  }

  const limitMessage = (name, platform) => (platform === 'tiktok'
    ? `${name} already has 5 drafts waiting in its TikTok inbox from the last 24 hours. Post them in the TikTok app first.`
    : `${name} has reached the limit of ${DAILY_LIMITS[platform]} posts per 24 hours around that time.`);

  // Checks one destination the way its platform would, so a post fails here rather than at its time.
  function prepareTarget(user, checks, target, { caption, publishAt, excludePostId = null }) {
    const account = store.getAccountFor(user.id, String(target?.accountId));
    if (!account) throw new HttpError(422, 'One of the chosen accounts is no longer connected.');
    if (account.needs_reconnect) throw new HttpError(422, `${account.name} needs to be reconnected first.`);
    const check = checks[account.platform];
    if (!check.ok) throw new HttpError(422, `${account.name}: ${check.issues.find((issue) => issue.level === 'error').text}`);
    const text = {
      caption: typeof target.caption === 'string' ? target.caption : caption,
      title: typeof target.title === 'string' ? target.title.trim() : null,
    };
    const problem = checkText(account.platform, text);
    if (problem) throw new HttpError(422, `${account.name}: ${problem}`);
    const limit = DAILY_LIMITS[account.platform];
    if (usedAround(account.id, account.platform, publishAt, excludePostId) >= limit) {
      throw new HttpError(422, limitMessage(account.name, account.platform));
    }
    return {
      accountId: account.id,
      platform: account.platform,
      ...text,
      ownCaption: text.caption !== caption,
      madeForKids: Boolean(target.madeForKids),
    };
  }

  function checkYouTubeAllowance(prepared) {
    const youtubeUploads = prepared.filter((target) => target.platform === 'youtube').length;
    if (youtubeUploads > 0 && store.countYouTubeUploadsSince(now() - DAY_MS) + youtubeUploads > SHARED_YOUTUBE_UPLOADS_PER_DAY) {
      throw new HttpError(422, "This server has used up today's YouTube upload allowance, which everyone here shares. Try YouTube again tomorrow.");
    }
  }

  app.post('/api/posts', express.json({ limit: '1mb' }), (req, res) => {
    const { videoId, caption = '', publishNow = false, targets } = req.body ?? {};
    const publishAt = publishNow === true ? now() : req.body?.publishAt;
    const video = store.getVideoFor(req.user.id, String(videoId));
    if (!video) throw new HttpError(422, 'This video is no longer on the server. A video that is not scheduled is removed after a day, so add it again.');
    if (typeof caption !== 'string') throw new HttpError(422, 'The caption is not valid.');
    if (!Number.isFinite(publishAt)) throw new HttpError(422, 'A publish time is required.');
    if (publishNow !== true && publishAt < now() + MIN_LEAD_MS) throw new HttpError(422, 'The publish time must be at least 1 minute from now.');
    if (!Array.isArray(targets) || targets.length === 0) throw new HttpError(422, 'Choose at least one account.');

    const checks = checkVideo(video.info);
    const prepared = targets.map((target) => prepareTarget(req.user, checks, target, { caption, publishAt }));
    checkYouTubeAllowance(prepared);

    const postId = store.createPost({ userId: req.user.id, videoId: video.id, caption, publishAt, targets: prepared });
    scheduler.kick();
    res.status(201).json({ id: postId });
  });

  app.get('/api/posts', (req, res) => {
    const nowMs = now();
    const posts = store.listPosts(req.user.id)
      .filter((post) => post.targets.length > 0)
      .map((post) => {
        const info = JSON.parse(post.info);
        const editable = postIsEditable(post, post.targets, nowMs);
        return {
          id: post.id,
          caption: post.caption,
          publishAt: post.publish_at,
          editable,
          video: {
            originalName: post.original_name,
            durationSec: info.durationSec,
            thumbUrl: post.has_thumb || post.has_cover ? `/api/videos/${post.video_id}/thumb` : null,
            // Only needed while accounts can still be added.
            ...(editable ? { checks: checkVideo(info) } : {}),
          },
          targets: post.targets.map((target) => ({ ...targetView(target), behind: isBehind(target, post, nowMs) })),
        };
      });
    res.json({ posts, serverTime: nowMs });
  });

  // Destinations being changed on their platform right now, which the scheduler and other requests leave alone.
  const changing = new Set();
  const isBusy = (id) => scheduler.isBusy(id) || changing.has(id);
  function lease(target) {
    changing.add(target.id);
    store.patchTarget(target.id, { next_run_at: now() + EDIT_LEASE_MS });
  }

  // Facebook and YouTube publish these by themselves.
  const passedToPlatform = (target) => target.platform !== 'tiktok' && (target.status === 'handed_off' || mayStillGoLive(target));

  function loadEditablePost(req) {
    const post = store.getPostFor(req.user.id, req.params.id);
    if (!post) throw new HttpError(404, 'Post not found.');
    const targets = store.postTargetsFull(post.id);
    if (targets.some((target) => target.status === 'published')) {
      throw new HttpError(409, "Part of this post is already live, so it can't be changed. Make a new post instead.");
    }
    if (!postIsEditable(post, targets, now())) {
      throw new HttpError(409, "It's too close to the publish time, or it has passed, so this post can't be changed. Make a new post instead.");
    }
    return { post, targets };
  }

  // Adds accounts to a post already on the schedule, with its video, caption, and time.
  app.post('/api/posts/:id/targets', express.json({ limit: '1mb' }), (req, res) => {
    const { post, targets: existing } = loadEditablePost(req);
    const { targets } = req.body ?? {};
    if (!Array.isArray(targets) || targets.length === 0) throw new HttpError(422, 'Choose at least one account.');
    const checks = checkVideo(store.getVideoFor(req.user.id, post.video_id).info);
    const chosen = new Set();
    const prepared = targets.map((target) => {
      const ready = prepareTarget(req.user, checks, target, { caption: post.caption, publishAt: post.publish_at });
      if (chosen.has(ready.accountId)) throw new HttpError(422, 'An account is chosen twice.');
      chosen.add(ready.accountId);
      const already = existing.find((row) => row.account_id === ready.accountId && row.status !== 'canceled');
      if (already) {
        const hint = already.status === 'failed' || already.status === 'missed' ? ' Use Retry on it instead.' : '';
        throw new HttpError(409, `${already.account_name} is already in this post.${hint}`);
      }
      return ready;
    });
    checkYouTubeAllowance(prepared);
    store.addTargets(post.id, prepared);
    scheduler.kick();
    res.status(201).json({ added: prepared.length });
  });

  // Changes the caption, the YouTube title, or the time. A destination with its own caption keeps it.
  app.patch('/api/posts/:id', express.json({ limit: '1mb' }), async (req, res) => {
    const { post, targets } = loadEditablePost(req);
    const body = req.body ?? {};
    const caption = body.caption ?? post.caption;
    const publishAt = body.publishAt ?? post.publish_at;
    const title = body.title == null ? null : String(body.title).trim();
    if (typeof caption !== 'string') throw new HttpError(422, 'The caption is not valid.');
    if (!Number.isFinite(publishAt)) throw new HttpError(422, 'The publish time is not valid.');
    const moved = publishAt !== post.publish_at;
    if (moved && publishAt < now() + MIN_LEAD_MS) throw new HttpError(422, 'The publish time must be at least 1 minute from now.');

    const changes = targets
      .filter((target) => target.status !== 'canceled')
      .map((target) => ({
        target,
        next: {
          caption: target.own_caption ? target.caption : caption,
          title: target.platform === 'youtube' && title != null ? title : target.title,
          publish_at: publishAt,
        },
      }))
      .filter(({ target, next }) => next.caption !== target.caption || next.title !== target.title || next.publish_at !== target.publish_at);

    for (const { target, next } of changes) {
      const problem = checkText(target.platform, next);
      if (problem) throw new HttpError(422, `${target.account_name}: ${problem}`);
      const limit = DAILY_LIMITS[target.platform];
      // A TikTok draft already sent stays where it is, so only one still waiting can run into the limit.
      if (next.publish_at !== target.publish_at && ACTIVE_STATUSES.includes(target.status) && (target.platform !== 'tiktok' || target.status === 'waiting') && usedAround(target.account_id, target.platform, publishAt, post.id) >= limit) {
        throw new HttpError(422, limitMessage(target.account_name, target.platform));
      }
    }
    const onPlatform = (target) => ACTIVE_STATUSES.includes(target.status) || mayStillGoLive(target);
    const live = changes.filter(({ target }) => onPlatform(target));
    if (live.some(({ target }) => isBusy(target.id))) throw new HttpError(409, BUSY);
    // Nothing in between awaits, so the scheduler can't pick these up while the platforms are being told.
    for (const { target } of live) lease(target);

    const failures = [];
    for (const { target, next } of changes) {
      if (!onPlatform(target)) {
        store.patchTarget(target.id, next);
        continue;
      }
      const account = store.getAccount(target.account_id);
      // One Airslot lost track of is still scheduled there, so it is changed there and then followed again.
      const { failedFrom, restart, ...stage } = target.stage;
      const followed = { status: failedFrom && !ACTIVE_STATUSES.includes(target.status) ? failedFrom : target.status, stage };
      try {
        if (passedToPlatform(target) && now() >= target.publish_at) throw new PermanentError('its earlier publish time has passed.');
        const patch = await platforms[target.platform].edit({ ...target, ...followed, ...next }, account, scheduler.context);
        store.patchTarget(target.id, { ...next, ...followed, error: null, attempts: 0, ...patch, next_run_at: patch.next_run_at ?? now() });
      } catch (err) {
        store.patchTarget(target.id, { next_run_at: ACTIVE_STATUSES.includes(target.status) ? now() : null });
        if (err instanceof AuthError) store.markNeedsReconnect(account.id);
        const reason = err instanceof AuthError ? 'its access has expired, so reconnect it on the Accounts page.' : err.message;
        failures.push(`${PLATFORM_NAMES[target.platform]} ${target.account_name} kept the old version: ${reason}`);
        console.error(`[edit ${target.platform}] ${target.id}: ${err.message}${err.detail ? ` (${err.detail})` : ''}`);
      } finally {
        changing.delete(target.id);
      }
    }
    // Whatever changed decides what the post says. A destination left behind is marked, and saving again redoes only that one.
    if (failures.length === 0 || failures.length < changes.length) store.updatePost(post.id, { caption, publishAt });
    scheduler.kick();
    if (failures.length > 0) throw new HttpError(502, `Not everything changed. ${failures.join(' ')} Save again to try once more.`);
    res.json({ ok: true });
  });

  app.delete('/api/posts/:id', (req, res) => {
    const post = store.getPostFor(req.user.id, req.params.id);
    if (!post) throw new HttpError(404, 'Post not found.');
    if (store.postTargets(post.id).some((target) => ACTIVE_STATUSES.includes(target.status))) {
      throw new HttpError(409, 'Some destinations are still active. Cancel them first.');
    }
    removePost(post.id);
    res.status(204).end();
  });

  function loadTarget(req) {
    const target = store.getTargetFor(req.user.id, req.params.id);
    if (!target) throw new HttpError(404, 'Destination not found.');
    return target;
  }

  app.post('/api/targets/:id/retry', (req, res) => {
    const target = loadTarget(req);
    if (target.status !== 'failed' && target.status !== 'missed') throw new HttpError(409, "This destination hasn't failed.");
    if (store.getAccount(target.account_id).needs_reconnect) throw new HttpError(409, `${target.account_name} needs to be reconnected first.`);
    const { failedFrom, restart, ...stage } = target.stage;
    const pastGrace = now() > target.publish_at + config.schedule.missedGraceMs;
    store.patchTarget(target.id, {
      status: restart ? 'waiting' : failedFrom ?? 'waiting',
      stage: restart ? {} : stage,
      error: null,
      attempts: 0,
      next_run_at: now(),
      ...(pastGrace ? { publish_at: now() } : {}),
    });
    scheduler.kick();
    res.json({ target: targetView(store.getTarget(target.id)) });
  });

  app.post('/api/targets/:id/cancel', async (req, res) => {
    const target = loadTarget(req);
    const active = ACTIVE_STATUSES.includes(target.status);
    if (!active && target.status !== 'failed' && target.status !== 'missed') throw new HttpError(409, 'This destination is no longer active.');
    if (isBusy(target.id)) throw new HttpError(409, BUSY);
    const platform = PLATFORM_NAMES[target.platform];
    const mayBeLive = passedToPlatform(target) && now() >= target.publish_at;
    // Deleting here could take down a video people are already watching.
    if (active && mayBeLive) {
      throw new HttpError(409, `The publish time has passed, so this may already be live on ${platform}. If you don't want it, delete it there.`);
    }
    if (active || (mayStillGoLive(target) && !mayBeLive)) {
      lease(target);
      try {
        await platforms[target.platform].cancel(target, store.getAccount(target.account_id), scheduler.context);
      } catch (err) {
        store.patchTarget(target.id, { next_run_at: active ? target.next_run_at : null });
        if (err instanceof AuthError) {
          throw new HttpError(502, `Access to ${target.account_name} has expired, so ${platform} still has this video. Reconnect the account and cancel again, or delete the video on ${platform}.`);
        }
        throw new HttpError(502, `Couldn't cancel on the platform: ${err.message}`);
      } finally {
        changing.delete(target.id);
      }
    }
    store.patchTarget(target.id, { status: 'canceled', next_run_at: null, error: null });
    res.json({ target: targetView(store.getTarget(target.id)) });
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use((err, req, res, _next) => {
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.end();
    res.status(status).json({ error: status >= 500 && !(err instanceof HttpError) ? 'Something went wrong on the server.' : err.message });
  });

  return app;
}
