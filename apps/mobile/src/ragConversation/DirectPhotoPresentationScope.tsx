import { AppState } from 'react-native';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  updateDirectPhotoPresentations,
  type DirectPhotoPresentation,
  type PublishDirectPhoto,
} from './directPhotoPresentation';
import { OwnedColdPhotoDisplayContext } from './ownedColdPhotoDisplay';
import { acceptedPhotoPresentation } from './acceptedPhotoPresentation';
import { useOwnedColdPhotoNativeDisplay } from './useOwnedColdPhotoNativeDisplay';

const noAccepted = () => null;
const noSubscription = () => () => {};
const subscribeAppPhase = (listener: () => void) => {
  const phase = AppState.addEventListener('change', listener);
  return () => phase.remove();
};
const empty: readonly DirectPhotoPresentation[] = [];
const Value = createContext(empty);
const Publish = createContext<PublishDirectPhoto | undefined>(undefined);

/** The active Conversation workspace alone owns the mounted image preview. */
export function DirectPhotoPresentationScope({
  sessionId,
  available: sceneAvailable,
  routeCurrent,
  ownerKey,
  nativeColdRoute = false,
  children,
}: {
  readonly sessionId: number;
  readonly available: boolean;
  readonly routeCurrent?: () => boolean;
  readonly ownerKey?: object;
  readonly nativeColdRoute?: boolean;
  readonly children: ReactNode;
}) {
  // The route predicate can depend on AppState even when the session snapshot
  // never changes. Keep exactly that predicate and repaint on foreground only
  // when its outcome changes; do not relax photo visibility in the switcher.
  const currentRoute = useSyncExternalStore(
    routeCurrent ? subscribeAppPhase : noSubscription,
    () => routeCurrent?.() ?? true,
  );
  const available = sceneAvailable && currentRoute;
  const inheritedColdOwner = useContext(OwnedColdPhotoDisplayContext);
  const nativeColdOwner = useOwnedColdPhotoNativeDisplay(
    sessionId,
    available && nativeColdRoute,
  );
  const coldOwner = nativeColdRoute ? nativeColdOwner : inheritedColdOwner;
  const [value, setValue] = useState(empty);
  const accepted = ownerKey && acceptedPhotoPresentation(ownerKey);
  const outgoing = useSyncExternalStore(
    accepted?.subscribe ?? noSubscription,
    accepted?.getSnapshot ?? noAccepted,
  );
  const currentRows =
    available && value.every(row => row.sessionId === sessionId)
      ? value
      : empty;
  const displayed =
    available && outgoing?.sessionId === sessionId
      ? [
          ...currentRows.filter(item => item.requestId !== outgoing.requestId),
          outgoing,
        ]
      : currentRows;
  const owner = useRef({ available, sessionId });
  owner.current = { available, sessionId };
  const publish = useCallback<PublishDirectPhoto>(event => {
    const current = owner.current;
    if (
      event &&
      'sessionId' in event &&
      (!current.available || current.sessionId !== event.sessionId)
    )
      return;
    setValue(prior => updateDirectPhotoPresentations(prior, event));
  }, []);
  useEffect(() => {
    setValue(prior =>
      available && prior.every(row => row.sessionId === sessionId)
        ? prior
        : empty,
    );
  }, [available, sessionId]);
  return (
    <Publish.Provider value={publish}>
      <Value.Provider value={displayed}>
        {/* The screen gate narrows an independently granted reader. Archive
            markers and outgoing previews cannot mint a loan. */}
        <OwnedColdPhotoDisplayContext.Provider
          value={
            available && coldOwner?.sessionId === sessionId
              ? coldOwner
              : undefined
          }
        >
          {children}
        </OwnedColdPhotoDisplayContext.Provider>
      </Value.Provider>
    </Publish.Provider>
  );
}

export function useDirectPhotoPublisher() {
  return useContext(Publish);
}

export function useDirectPhotoPresentation() {
  return useContext(Value);
}
