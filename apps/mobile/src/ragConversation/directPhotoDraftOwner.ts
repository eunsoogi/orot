import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { AppState } from 'react-native';
import { createConversationListeners } from './conversationListeners';
import { createComposerDocuments } from './composerDocuments';
import { conversationExecutionNative } from './conversationExecutionNative';

/** One app session store owns at most one settled, unsent group in memory.
 * A protection change suspends new work without retiring the visible draft. */
export function createDirectPhotoDraftOwner(
  activeId: () => number | false,
  /** The app shows one conversation: unsent photos and documents stay with its
   * composer. */
  followsActive = false,
) {
  type Draft = Readonly<{ id: number; images: readonly string[] }>;
  let selectedId = activeId();
  const owns = (id: number) => activeId() === id;
  let draft: Draft | undefined;
  let paused = false;
  let locked = false;
  let epoch = 0;
  let stop: (() => void) | undefined;
  let disposed = false;
  const changes = createConversationListeners();
  const interruption = createConversationListeners();
  const suspension = createConversationListeners();
  const documents = createComposerDocuments();
  const returning = new Set<() => void>();
  const resume = () => {
    paused = false;
    for (const run of returning) {
      returning.delete(run);
      run();
    }
  };

  const clear = (id?: number) => {
    if (!draft || (id !== undefined && draft.id !== id)) return;
    draft = undefined;
    changes.emit();
  };

  const retire = (id?: number) => {
    if (id !== undefined && !owns(id)) return;
    clear(id);
    documents.clear();
    interruption.emit();
  };

  const connect = () => {
    if (stop || disposed) return;
    const native = conversationExecutionNative();
    const suspendProtection = () => {
      ++epoch;
      locked = true;
      paused = true;
      suspension.emit();
    };
    const transition = (phase: typeof AppState.currentState) => {
      if (phase !== 'active') {
        ++epoch;
        paused = true;
        suspension.emit();
        return;
      }
      if (!paused) return;
      if (!draft && !locked) {
        resume();
        return;
      }
      const expected = ++epoch;
      const finish = (available: boolean) => {
        if (
          disposed ||
          expected !== epoch ||
          AppState.currentState !== 'active'
        )
          return;
        if (!available) {
          suspendProtection();
          return;
        }
        locked = false;
        resume();
      };
      // Keep the existing mounted preview through benign app switcher phases,
      // but never allow another action until the native protection recheck.
      Promise.resolve()
        .then(() => native?.protectedDataAvailable())
        .then(
          value => finish(value === true),
          () => finish(false),
        );
    };
    const protection = native?.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      if (!event.available) suspendProtection();
      else if (locked && AppState.currentState === 'active')
        transition('active');
    });
    const phase = subscribeToAppStateChanges(transition);
    stop = () => {
      protection?.();
      phase.remove();
    };
    if (
      AppState.currentState === 'background' ||
      AppState.currentState === 'inactive'
    )
      transition(AppState.currentState);
  };

  return {
    connect,
    documents,
    clear,
    retire,
    paused: () => disposed || paused,
    /** Runs now, or once the person is back in the unlocked app. */
    whenActive(run: () => void) {
      if (disposed) return;
      if (paused) returning.add(run);
      else run();
    },
    /** The device was locked and nothing has confirmed the unlock since then. */
    locked: () => locked,
    revalidate() {
      const currentId = activeId();
      if (selectedId === currentId) return;
      selectedId = currentId;
      if (followsActive && currentId !== false) {
        if (draft) {
          draft = { ...draft, id: currentId };
          changes.emit();
        }
        interruption.emit();
      } else retire();
    },
    /** Puts back photos whose Send a change of conversation stopped. Photos that
     * were chosen meanwhile stay first; the next Send checks the limit. */
    restore(id: number, images: readonly string[]) {
      if (disposed || !owns(id)) return;
      draft = { id, images: [...(draft?.images ?? []), ...images] };
      changes.emit();
    },
    read(id: number) {
      return draft?.id === id && owns(id) ? draft.images : undefined;
    },
    replace(id: number, images?: readonly string[]) {
      if (disposed || !owns(id)) return;
      if (!images?.length) return clear(id);
      if (paused) return;
      draft = { id, images };
      changes.emit();
    },
    subscribe: changes.subscribe,
    onRetire: interruption.subscribe,
    interrupt(onRetire: () => void, suspend = onRetire) {
      const stopRetire = interruption.subscribe(onRetire);
      const stopSuspend = suspension.subscribe(suspend);
      return () => {
        stopRetire();
        stopSuspend();
      };
    },
    dispose() {
      disposed = true;
      ++epoch;
      stop?.();
      stop = undefined;
      // The app owner is unmounting; forget bytes before releasing its observers.
      draft = undefined;
      documents.clear();
      returning.clear();
      changes.dispose();
      interruption.dispose();
      suspension.dispose();
    },
  };
}
