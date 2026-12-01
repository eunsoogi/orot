import { createContext, useContext, useEffect, useState } from 'react';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { DisplayMessage } from './conversationDisplayMessage';
import { readStoredConversationPhoto } from './conversationStoredPhotos';

export type StoredPhotoRoute = Readonly<{
  lease: { id: string; version: number };
  current: () => boolean;
}>;
export const StoredPhotoRouteContext = createContext<
  StoredPhotoRoute | undefined
>(undefined);

export function useStoredConversationPhoto(message: DisplayMessage) {
  const owner = useContext(StoredPhotoRouteContext);
  const reply =
    message.role === 'user' &&
    message.savedHistoryDisplayOnly &&
    message.restoredHistory &&
    message.photoAttached
      ? message.archivedDirectPhotoId
      : undefined;
  const [photo, setPhoto] = useState<{
    owner: StoredPhotoRoute;
    reply: string;
    images: string[];
    current: () => boolean;
  }>();
  useEffect(() => {
    setPhoto(undefined);
    if (!owner || !reply) return;
    const protection = createNativeProtectedDataWitness();
    if (!protection) return;
    let invalidated = false;
    let flight: object | undefined;
    let recoveryPending = false;
    const retire = () => {
      flight = undefined;
      recoveryPending = false;
      setPhoto(undefined);
    };
    const invalidate = () => {
      invalidated = true;
      retire();
    };
    const owns = () =>
      !invalidated && owner.current() && protection.isForeground();
    const admit = () => {
      if (!owns()) return;
      if (flight) {
        recoveryPending = true;
        return;
      }
      const attempt = {};
      flight = attempt;
      const current = () => flight === attempt && owns();
      let published = false;
      (async () => {
        if (!current() || !(await protection.confirmAvailable()) || !current())
          return;
        const images = await readStoredConversationPhoto(
          owner.lease,
          reply,
          current,
        );
        if (
          !images ||
          !current() ||
          !(await protection.confirmAvailable()) ||
          !current()
        )
          return;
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
      protection.subscribeToLoss(retire),
      subscribeConversationVisibility(invalidate),
      subscribeLocalDataClear(invalidate),
      subscribeLocalSourceDeletion(invalidate),
    ];
    let stopRecovery: (() => void) | undefined;
    try {
      // These notifications wake a fresh read; only its protected reproof can show pixels.
      stopRecovery = conversationExecutionNative()?.subscribe(event => {
        if (
          event.kind === 'foreground' ||
          (event.kind === 'protectedData' && event.available)
        )
          queueMicrotask(admit);
      });
    } catch {
      // Loss remains sticky if the recovery listener cannot be installed.
    }
    admit();
    return () => {
      invalidated = true;
      flight = undefined;
      stopRecovery?.();
      stop.forEach(remove => remove());
    };
  }, [owner, reply]);
  return photo?.owner === owner && photo?.reply === reply && photo?.current()
    ? photo?.images
    : undefined;
}
