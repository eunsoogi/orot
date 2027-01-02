import { retireAcceptedPhotoPresentation } from './acceptedPhotoPresentation';
import type { ConversationSessionOptions } from './conversationSessionTypes';
import { createConversationDirectPhotoRetention } from './conversationDirectPhotoRetention';
import { createDirectPhotoDraftOwner } from './directPhotoDraftOwner';
import { createConversationPhotoImport } from './conversationPhotoImport';

/** Expose the existing photo ownership surface without duplicating delivery policy. */
export function conversationPhotoSurface(
  options: ConversationSessionOptions,
  activeId: () => number | false,
) {
  const surface = {
    directPhotoDrafts: createDirectPhotoDraftOwner(
      activeId,
      Boolean(options.continuousSession),
    ),
    photoDrafts: createConversationPhotoImport(),
    photoRetirement: options.photoPreparation?.retirement,
    photoDeliveryAvailable: Boolean(
      options.photoPreparation && options.retention,
    ),
    mediaTools: options.mediaTools,
  };
  return {
    ...surface,
    /** True when the currently active session still holds unsent or returned direct photos. */
    hasActivePhotos() {
      const id = activeId();
      return (
        id !== false && Boolean(surface.directPhotoDrafts.read(id)?.length)
      );
    },
    clear(dispose = false) {
      retireAcceptedPhotoPresentation(surface.directPhotoDrafts);
      surface.photoDrafts.clear().catch(() => {});
      if (dispose) surface.directPhotoDrafts.dispose();
      else surface.directPhotoDrafts.retire();
    },
    retain(
      find: Parameters<
        typeof createConversationDirectPhotoRetention
      >[1]['find'],
      update: Parameters<
        typeof createConversationDirectPhotoRetention
      >[1]['update'],
      nextId: () => number,
    ) {
      // Expose only the public photo controls; the local writer still binds the active session.
      return {
        ...surface,
        retainDirectPhoto: createConversationDirectPhotoRetention(
          options,
          { find, update, nextId },
          id => activeId() === id,
        ),
      };
    },
  };
}
