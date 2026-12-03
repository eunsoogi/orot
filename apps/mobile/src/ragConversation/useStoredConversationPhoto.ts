import { createContext, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { conversationExecutionNative } from './conversationExecutionNative';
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
    const protection = createNativeProtectedDataWitness();
    if (!protection) return;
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
    const owns = () =>
      !invalidated && owner.current() && protection.isForeground();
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
        if (!current() || !(await protection.confirmAvailable()) || !current())
          return;
        // A second positive notification may wake a blocked protection probe,
        // but it must not replay an unconfirmed row's completed physical read.
        readAttempted = true;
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
    const foreground = unconfirmed
      ? AppState.addEventListener('change', phase => {
          if (phase === 'active') queueMicrotask(admit);
        })
      : undefined;
    admit();
    return () => {
      invalidated = true;
      flight = undefined;
      stopRecovery?.();
      foreground?.remove();
      stop.forEach(remove => remove());
    };
  }, [owner, reply, unconfirmed]);
  return photo?.owner === owner && photo?.reply === reply && photo?.current()
    ? photo?.images
    : undefined;
}
