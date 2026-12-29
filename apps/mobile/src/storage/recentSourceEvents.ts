/** Listeners learn only that a write was committed, never which source. */
function committedSignal() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // The saved source stays committed even when a scene observer has gone away.
        }
      }
    },
  };
}

const sources = committedSignal();
const transcripts = committedSignal();

export const subscribeRecentSourceSaved = sources.subscribe;
/** Signal only successful persisted imports/audio links, without exposing source identities. */
export const notifyRecentSourceSaved = sources.notify;

/** A finished transcript adds readable content to a recording that is already
 * listed. It is not a new source, so source lists must not reload for it. */
export const subscribeTranscriptSaved = transcripts.subscribe;
export const notifyTranscriptSaved = transcripts.notify;
