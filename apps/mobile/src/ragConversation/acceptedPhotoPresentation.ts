import type { DirectPhotoPresentation } from './directPhotoPresentation';

type Entry = Readonly<{
  token: AbortController;
  photo: DirectPhotoPresentation;
}>;

/** Only an accepted and still-running outgoing photo can leave the mounted
 * route. The registry retains no completed images and never admits transport. */
const byOwner = new WeakMap<
  object,
  ReturnType<typeof createAcceptedPhotoPresentation>
>();
function createAcceptedPhotoPresentation() {
  let entry: Entry | null = null;
  let unleased: Readonly<{
    token: AbortController;
    sessionId: number;
    photo?: DirectPhotoPresentation;
  }> | null = null;
  let interruption: number | null = null;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const retire = (token: AbortController) => {
    if (entry?.token !== token) return;
    entry = null;
    notify();
  };
  return {
    getInterruption: () => interruption,
    clearInterruption(sessionId: number) {
      if (interruption !== sessionId) return;
      interruption = null;
      notify();
    },
    /** Explains the disappearance of a transfer whose message did not return. */
    showInterruption(sessionId: number) {
      interruption = sessionId;
      notify();
    },
    // Record the active unleased request identity and pending preview while
    // running, so a route return can redraw progress without background authority.
    observeUnleased(
      token: AbortController,
      sessionId: number,
      photo?: DirectPhotoPresentation,
    ) {
      const close = () => {
        token.signal.removeEventListener('abort', close);
        if (unleased?.token !== token) return;
        unleased = null;
        notify();
      };
      if (!token.signal.aborted) {
        unleased = {
          token,
          sessionId,
          photo: photo?.pending ? photo : undefined,
        };
        token.signal.addEventListener('abort', close, { once: true });
        notify();
      }
      return close;
    },
    /** The conversation holding an admitted short background lease, if any. */
    getLeasedSession: () => entry?.photo.sessionId ?? null,
    /** The conversation whose photo message is under way, with a lease or not. */
    getRunning: () => entry?.photo.sessionId ?? unleased?.sessionId ?? null,
    getSnapshot: () => entry?.photo ?? unleased?.photo ?? null,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    accept(photo: DirectPhotoPresentation, token: AbortController) {
      if (!photo.pending || entry || token.signal.aborted) return;
      const close = () => {
        token.signal.removeEventListener('abort', close);
        retire(token);
      };
      interruption = null;
      entry = { photo, token };
      token.signal.addEventListener('abort', close, { once: true });
      notify();
      return {
        current: () => entry?.token === token && !token.signal.aborted,
        close,
      };
    },
    stop(sessionId: number) {
      const token =
        entry?.photo.sessionId === sessionId
          ? entry.token
          : unleased?.sessionId === sessionId
            ? unleased.token
            : undefined;
      if (!token) return false;
      token.abort();
      return true;
    },
    stopAll() {
      const current = entry;
      const local = unleased;
      unleased = null;
      interruption = null;
      local?.token.abort();
      if (current) current.token.abort();
      else notify();
    },
  };
}

export function acceptedPhotoPresentation(ownerKey: object) {
  const existing = byOwner.get(ownerKey);
  if (existing) return existing;
  const created = createAcceptedPhotoPresentation();
  byOwner.set(ownerKey, created);
  return created;
}

/** The policy facade and session store agree on this one app-owned identity. */
export function retireAcceptedPhotoPresentation(ownerKey: object) {
  byOwner.get(ownerKey)?.stopAll();
}
