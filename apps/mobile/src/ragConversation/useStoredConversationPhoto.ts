import { pendingPresentationRead } from '../storage/pendingPresentationRead';
import { createContext, useContext, useEffect, useState } from 'react';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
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
  // A photo stays with the conversation that stores its message.
  const earlier = message.earlierConversation;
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
    const owns = () => !invalidated && owner.current();
    const stopRead = pendingPresentationRead(
      async signal => {
        const current = () => !signal.aborted && owns();
        if (!current()) return;
        const images = await readStoredConversationPhoto(
          earlier ?? owner.lease,
          reply,
          current,
        );
        if (!images || !current()) return;
        setPhoto({
          owner,
          reply,
          current: owns,
          images: images.map(image => 'data:image/jpeg;base64,' + image),
        });
      },
      () => {},
      true,
    );
    const invalidate = () => {
      invalidated = true;
      stopRead();
      setPhoto(undefined);
    };
    const stop = [
      subscribeConversationVisibility(invalidate),
      subscribeLocalDataClear(invalidate),
      subscribeConversationSourceDeletion(invalidate),
    ];
    return () => {
      invalidated = true;
      stopRead();
      stop.forEach(remove => remove());
    };
  }, [earlier, owner, reply, unconfirmed]);
  return photo?.owner === owner && photo?.reply === reply && photo?.current()
    ? photo?.images
    : undefined;
}
