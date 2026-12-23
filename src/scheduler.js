import { rmSync } from 'node:fs';
import path from 'node:path';
import { AuthError, PermanentError, WaitError } from './platforms/http.js';
import { mayStillGoLive } from './platforms/index.js';
import { coverFile, videoFiles } from './store.js';

const MINUTE = 60_000;
const SWEEP_EVERY_MS = 60 * MINUTE;
const UNUSED_VIDEO_MS = 24 * 60 * MINUTE;
const BACKOFF_MS = [MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE];
const RECHECK_MS = 30 * MINUTE;
const HEARTBEAT_MS = MINUTE;
// An upload this close to its publish time doesn't wait behind ones that have hours left.
const URGENT_MS = 30 * MINUTE;
const TIKTOK_DRAFT_MS = 3 * 24 * 60 * MINUTE;
const PLATFORM_NAMES = { facebook: 'Facebook', youtube: 'YouTube' };
const NOT_YET_LIVE = new Set(['waiting', 'uploading', 'processing', 'ready']);

export function createScheduler({ store, platforms, config, now = Date.now, log = console, onProblem = () => {} }) {
  const { tickMs, concurrency, missedGraceMs } = config.schedule;
  const videosDir = path.join(config.dataDir, 'videos');
  const inFlight = new Map();
  let timer = null;
  let lastSweep = -Infinity;
  let lastBeat = -Infinity;

  const removeFiles = (video) => {
    for (const file of videoFiles(video)) rmSync(path.join(videosDir, file), { force: true });
  };

  // Only ever touches this server's record and file. Nothing here calls a platform, so what went live stays live.
  function sweep() {
    for (const postId of store.expiredPostIds(now() - config.retention.postMs)) {
      const orphan = store.deletePost(postId);
      if (orphan) removeFiles(orphan);
    }
    for (const video of store.removeUnusedVideos(now() - UNUSED_VIDEO_MS)) removeFiles(video);
  }

  const ctx = {
    now,
    log,
    videoPath: (target) => path.join(videosDir, target.file_name),
    coverPath: (target) => path.join(videosDir, coverFile(target.video_id)),
    coverUrl: (target) => `${config.baseUrl}/covers/${target.cover_token}.jpg`,
    mediaUrl: (token) => `${config.baseUrl}/media/${token}.mp4`,
    loadAccount: (accountId) => store.getAccount(accountId),
    saveStage: (targetId, stage) => store.patchTarget(targetId, { stage }),
    saveAccessToken: (accountId, token, expiresAt, refreshToken) => store.saveAccessToken(accountId, token, expiresAt, refreshToken),
  };

  function fail(target, err) {
    // Going without the cover didn't help, so the cover wasn't the problem. A retry should send it again.
    const { skipCover, coverNote, ...kept } = target.stage;
    const stage = { ...(skipCover ? kept : target.stage), failedFrom: target.status, restart: Boolean(err.restart) };
    store.patchTarget(target.id, { status: 'failed', stage, error: err.message, next_run_at: null });
    onProblem(store.getTarget(target.id));
  }

  function expiredAccess(target) {
    const platform = PLATFORM_NAMES[target.platform];
    if (!mayStillGoLive({ ...target, status: 'failed', stage: { failedFrom: target.status } })) {
      return 'Access to this account has expired. Reconnect it on the Accounts page, then retry.';
    }
    return now() < target.publish_at
      ? `Access to this account has expired, but ${platform} still has this video and publishes it at its time. Don't post it again. Reconnect on the Accounts page, then check again.`
      : `Access to this account has expired, so Airslot can't tell whether this went live on ${platform}. Look there first. To let Airslot check, reconnect on the Accounts page, then check again.`;
  }

  // The platform already has these, so an outage says nothing about whether they will go out.
  function worthRechecking(target) {
    if (target.status !== 'handed_off') return false;
    return now() <= target.publish_at + (target.platform === 'tiktok' ? TIKTOK_DRAFT_MS : missedGraceMs);
  }

  async function run(target) {
    const account = store.getAccount(target.account_id);

    if (NOT_YET_LIVE.has(target.status) && now() > target.publish_at + missedGraceMs) {
      store.patchTarget(target.id, {
        status: 'missed',
        stage: { ...target.stage, failedFrom: target.status },
        error: 'The publish time passed while the app was off or kept failing.',
        next_run_at: null,
      });
      onProblem(store.getTarget(target.id));
      return;
    }

    try {
      const patch = await platforms[target.platform].step(target, account, ctx);
      const changed = patch.status && patch.status !== target.status;
      store.patchTarget(target.id, { ...patch, error: null, attempts: changed ? 0 : target.attempts });
    } catch (err) {
      if (err instanceof AuthError) {
        store.markNeedsReconnect(account.id);
        fail(target, new PermanentError(expiredAccess(target)));
      } else if (err instanceof PermanentError) {
        fail(target, err);
      } else if (err instanceof WaitError) {
        const retryAt = now() + err.waitMs;
        // Waiting past the point where the post would be marked Missed only hides the reason.
        if (retryAt > target.publish_at + missedGraceMs) fail(target, new PermanentError(`${err.message} Press Retry once it has lifted.`));
        else store.patchTarget(target.id, { error: err.message, next_run_at: retryAt });
      } else if (target.attempts >= BACKOFF_MS.length && worthRechecking(target)) {
        store.patchTarget(target.id, { error: err.message, next_run_at: now() + RECHECK_MS });
      } else if (target.attempts >= BACKOFF_MS.length) {
        fail(target, err);
      } else {
        store.patchTarget(target.id, {
          error: err.message,
          attempts: target.attempts + 1,
          next_run_at: now() + BACKOFF_MS[target.attempts],
        });
      }
      log.error(`[${target.platform}] ${target.id}: ${err.message}${err.detail ? ` (${err.detail})` : ''}`);
    }
  }

  function tick() {
    if (now() - lastBeat >= HEARTBEAT_MS) {
      lastBeat = now();
      store.setMeta('last_seen', String(lastBeat));
    }
    if (now() - lastSweep >= SWEEP_EVERY_MS) {
      lastSweep = now();
      try {
        sweep();
      } catch (err) {
        log.error(err);
      }
    }
    // Sending a file can take many minutes, so uploads have places of their own and never hold up a post that is due.
    const due = store.dueTargets(now()).sort((a, b) => a.publish_at - b.publish_at);
    for (const target of due) {
      if (inFlight.has(target.id)) continue;
      const uploads = target.status === 'uploading';
      const urgent = uploads && target.publish_at - now() <= URGENT_MS;
      const running = [...inFlight.values()].filter((entry) => entry.uploads === uploads).length;
      if (running >= concurrency + (urgent ? 1 : 0)) continue;
      const job = run(target)
        .catch((err) => log.error(err))
        .finally(() => inFlight.delete(target.id));
      inFlight.set(target.id, { uploads, job });
    }
    return settled();
  }

  const settled = () => Promise.all([...inFlight.values()].map((entry) => entry.job));

  return {
    tick,
    kick: () => setImmediate(tick),
    isBusy: (targetId) => inFlight.has(targetId),
    start() {
      timer = setInterval(tick, tickMs);
      tick();
    },
    async stop() {
      clearInterval(timer);
      await settled();
    },
    context: ctx,
  };
}
