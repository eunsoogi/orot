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
    /** Unsent attachment state for the active session before a conversation switch. */
    activeAttachments() {
      const id = activeId();
      return {
        photos:
          id !== false && Boolean(surface.directPhotoDrafts.read(id)?.length),
        documents: surface.directPhotoDrafts.documents.all().length > 0,
      };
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
