// Keeps an unfinished New post through a reload. It stays in this tab only, and is gone once the tab is closed.

const KEY = 'draft';

// Storage can be blocked, such as in some private windows. The form then works as before, without surviving a reload.
export function saveDraft(draft, userId, accounts = []) {
  try {
    if (!draft || !userId) {
      sessionStorage.removeItem(KEY);
      return;
    }
    sessionStorage.setItem(KEY, JSON.stringify({
      userId,
      videoId: draft.video?.id ?? draft.pendingVideo?.id ?? null,
      uploading: Boolean(draft.upload && !draft.upload.loading),
      cover: draft.pendingVideo?.cover ?? { mode: draft.cover.mode, atMs: draft.cover.atMs },
      caption: draft.caption,
      publishNow: draft.publishNow,
      publishAt: draft.publishAt,
      // Kept as what was turned off, so an account connected in the meantime starts turned on like any other.
      turnedOff: accounts.filter((account) => !account.needsReconnect && !draft.selected.has(account.id)).map((account) => account.id),
      captions: draft.captions,
      title: draft.title,
      madeForKids: draft.madeForKids,
    }));
  } catch {
    // Nothing to do: the draft is still on screen.
  }
}

export function readDraft(userId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    return saved?.userId === userId ? saved : null;
  } catch {
    return null;
  }
}
