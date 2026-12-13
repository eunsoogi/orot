import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createContext, useContext, useEffect, useState } from 'react';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { DisplayMessage } from './conversationDisplayMessage';
import { readStoredConversationPhoto } from './conversationStoredPhotos';
import { storedPhotoReplyForMessage } from './conversationBubblePaint';

export type StoredPhotoRoute = Readonly<{
  lease: { id: string; version: number };
  current: () => boolean;
}>;
export const StoredPhotoRouteContext = createContext<
  StoredPhotoRoute | undefined
>(undefined);

export function useStoredConversationPhoto(message: DisplayMessage) {
  const owner = useContext(StoredPhotoRouteContext);
  const reply = storedPhotoReplyForMessage(message);
  const unconfirmed = message.directPhotoStorageUnconfirmed === true;
  const [photo, setPhoto] = useState<{
    owner: StoredPhotoRoute;
    reply: string;
    images: string[];
    current: () => boolean;
  }>();
  useEffect(() => {
    setPhoto(undefined);
    if (!owner || !reply) return;
    let invalidated = false;
    let flight: object | undefined;
    let recoveryPending = false;
    let readAttempted = false;
    const retire = () => {
      flight = undefined;
      recoveryPending = false;
      readAttempted = false;
      setPhoto(undefined);
    };
    const invalidate = () => {
      invalidated = true;
      retire();
    };
    // The stored photo is read once; lock notifications and app phase keep it.
    // A real read failure stays a failure, and only a real change retires it.
    const owns = () => !invalidated && owner.current();
    const admit = () => {
      if (!owns() || (unconfirmed && readAttempted)) return;
      if (flight) {
        recoveryPending = true;
        return;
      }
      const attempt = {};
      flight = attempt;
      const current = () => flight === attempt && owns();
      let published = false;
      (async () => {
        if (!current()) return;
        // A foreground wake must not replay an unconfirmed row's completed
        // physical read.
        readAttempted = true;
        const images = await readStoredConversationPhoto(
          owner.lease,
          reply,
          current,
        );
        if (!images || !current()) return;
        published = true;
        setPhoto({
          owner,
          reply,
          current,
          images: images.map(image => 'data:image/jpeg;base64,' + image),
        });
      })()
        .catch(() => {})
        .finally(() => {
          if (flight !== attempt) return;
          const retry = recoveryPending;
          recoveryPending = false;
          if (!published) {
            flight = undefined;
            if (retry) admit();
          }
        });
    };
    const stop = [
      subscribeConversationVisibility(invalidate),
      subscribeLocalDataClear(invalidate),
      subscribeLocalSourceDeletion(invalidate),
    ];
    const foreground = unconfirmed
      ? subscribeToAppStateChanges(phase => {
          if (phase === 'active') queueMicrotask(admit);
        })
      : undefined;
    admit();
    return () => {
      invalidated = true;
      flight = undefined;
      foreground?.remove();
      stop.forEach(remove => remove());
    };
  }, [owner, reply, unconfirmed]);
  return photo?.owner === owner && photo?.reply === reply && photo?.current()
    ? photo?.images
    : undefined;
}
