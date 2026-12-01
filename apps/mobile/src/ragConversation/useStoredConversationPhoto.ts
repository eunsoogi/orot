import { createContext, useContext, useEffect, useState } from 'react';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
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
  }>();
  useEffect(() => {
    setPhoto(undefined);
    if (!owner || !reply) return;
    const protection = createNativeProtectedDataWitness();
    if (!protection) return;
    let retired = false;
    const retire = () => {
      retired = true;
      setPhoto(undefined);
    };
    const current = () =>
      !retired && owner.current() && protection.isForeground();
    const stop = [
      protection.subscribeToLoss(retire),
      subscribeConversationVisibility(retire),
      subscribeLocalDataClear(retire),
      subscribeLocalSourceDeletion(retire),
    ];
    (async () => {
      if (!current() || !(await protection.confirmAvailable()) || !current())
        return;
      const images = await readStoredConversationPhoto(
        owner.lease,
        reply,
        current,
      );
      if (
        images &&
        current() &&
        (await protection.confirmAvailable()) &&
        current()
      )
        setPhoto({
          owner,
          reply,
          images: images.map(image => 'data:image/jpeg;base64,' + image),
        });
    })().catch(() => {});
    return () => {
      retired = true;
      stop.forEach(remove => remove());
    };
  }, [owner, reply]);
  return owner?.current() && photo?.owner === owner && photo?.reply === reply
    ? photo?.images
    : undefined;
}
