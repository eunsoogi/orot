import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { createDirectPhotoDraftOwner } from './directPhotoDraftOwner';

export type DirectPhotoComposerState = {
  images?: readonly string[];
  picking?: true;
  sending?: true;
  message?: string;
};

/** `scene`: another route or composer took over. `suspended`: the app was left
 * or the device locked. `retired`: the conversation or its data is gone. */
export type DirectPhotoRelease = 'scene' | 'suspended' | 'retired';

/** Picker/send interactions still belong to the mounted composer. Only idle
 * previews follow the exact session store through a route remount. */
export function useDirectPhotoDraftLifecycle({
  owner,
  sessionId,
  routeVisible,
  release,
}: {
  readonly owner: ReturnType<typeof createDirectPhotoDraftOwner>;
  readonly sessionId: number;
  readonly routeVisible: boolean;
  /** Returns true when what the composer shows stays as it is. */
  readonly release: (why: DirectPhotoRelease) => boolean;
}) {
  const [interaction, setInteraction] = useState<DirectPhotoComposerState>({});
  const mounted = useRef(false);
  const settled = useSyncExternalStore(owner.subscribe, () =>
    owner.read(sessionId),
  );
  const setState = (next: DirectPhotoComposerState) => {
    if (next.picking || next.sending) {
      // An unfinished choice may still end without replacing the photos.
      if (next.sending) owner.clear(sessionId);
      setInteraction(next);
    } else {
      owner.replace(sessionId, next.images);
      setInteraction({ message: next.message });
    }
  };
  const discard = () => owner.clear(sessionId);
  const suspend = useCallback(
    (why: DirectPhotoRelease) => {
      if (!release(why)) setInteraction({});
    },
    [release],
  );
  useEffect(() => {
    mounted.current = true;
    const interrupt = owner.interrupt(
      () => suspend('retired'),
      () => suspend('suspended'),
    );
    owner.connect();
    return () => {
      mounted.current = false;
      interrupt();
      release('scene');
    };
  }, [owner, release, sessionId, suspend]);
  useEffect(() => {
    if (!routeVisible) suspend('scene');
  }, [routeVisible, suspend]);

  const state: DirectPhotoComposerState = routeVisible
    ? {
        ...interaction,
        images:
          interaction.picking || interaction.sending
            ? interaction.images
            : settled,
      }
    : {};
  return {
    state,
    setState,
    mounted,
    paused: {
      get current() {
        return owner.paused();
      },
    },
    discard,
  };
}
