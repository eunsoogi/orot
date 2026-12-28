import { createConversationStoredPhotos } from '../ragConversation/conversationStoredPhotos';
import { openLocalConversationArchiveDatabase } from './secureConversationArchiveDatabase';
import { captureIndependentReadRevision } from './protectedReadRevision';
import {
  type PhotoPeriod,
  type ConversationPhotoSubmission,
  createConversationStoredPhotoLinks,
  readConversationPhotoSubmissions,
} from './conversationStoredPhotoLinks';
import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import {
  canUseMedicalDocumentGeneration,
  currentMedicalDocumentGeneration,
} from '../medicalDocuments/medicalDocumentLifecycle';

const retiredInventoryFailures = new WeakSet<object>();

/** True when photo inventory failed after protected data, owner, or read revision retired. */
export function isRetiredPhotoInventoryFailure(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    retiredInventoryFailures.has(error)
  );
}

/** A run owns one period, one archive and the original session versions. A
 * hidden session is terminal even if the user subsequently undoes the hide.
 * No image bytes are retained in this inventory or returned by a recheck. */
export async function openConversationPhotoReview(
  window: PhotoPeriod,
  current: () => boolean,
) {
  const period = { ...window };
  const generation = currentMedicalDocumentGeneration();
  if (!current()) return;
  const database = await openLocalConversationArchiveDatabase().catch(
    () => undefined,
  );
  if (!database) return;
  // Opening the optional archive also loads its native database adapter.
  // A missing adapter must not prevent a report from using its other facts.
  const { isCurrentLocalAgentMemoryDatabase } =
    require('./secureDatabase') as typeof import('./secureDatabase');
  const owned = () =>
    current() &&
    isCurrentLocalAgentMemoryDatabase(database) &&
    canUseMedicalDocumentGeneration(generation);
  if (!owned()) return;
  // Keep inventory and file ownership on this same admitted connection.
  // Reopening after account or database replacement could bind a new owner.
  const links = createConversationStoredPhotoLinks(database, async () => {
    if (!owned()) {
      const error = new Error('Conversation archive database owner retired.');
      retiredInventoryFailures.add(error);
      throw error;
    }
  });
  const photos = createConversationStoredPhotos(async () => links);
  const revision = captureIndependentReadRevision(database);
  if (!revision || !owned()) return;
  // Optional inventory failure is recoverable only while this same
  // protected archive and read revision are still current.
  const groups = await readConversationPhotoSubmissions(database, period).catch(
    error => {
      if (!owned() || !revision.current()) {
        if (typeof error === 'object' && error !== null)
          retiredInventoryFailures.add(error);
        throw error;
      }
      return undefined;
    },
  );
  if (!groups || !owned() || !revision.current()) return;
  const sessions = new Set(groups.map(group => group.direct?.lease.id));
  return {
    groups,
    owned,
    subscribe(stop: () => void) {
      return subscribeConversationVisibility(session => {
        if (session === undefined || sessions.has(session)) stop();
      });
    },
    /** Reuse the same reader as Conversation. It checks the exact session
     * lease on both sides of the protected file read and validates the JPEGs. */
    read(
      direct: NonNullable<ConversationPhotoSubmission['direct']>,
      active: () => boolean,
    ) {
      return photos
        .read(direct.lease, direct.reply, () => owned() && active())
        .catch(() => undefined);
    },
    /** The asynchronous proof also covers submission time, deletion and
     * visibility. The synchronous revision closes the gap through native
     * admission or publication. Unrelated writes between steps may settle. */
    async recheck() {
      if (!owned()) return;
      const proof = captureIndependentReadRevision(database);
      if (!proof) return;
      if (!revision.current()) {
        const now = await readConversationPhotoSubmissions(
          database,
          period,
        ).catch(error => {
          if (!owned() || !revision.current()) {
            if (typeof error === 'object' && error !== null)
              retiredInventoryFailures.add(error);
          }
          throw error;
        });
        if (JSON.stringify(now) !== JSON.stringify(groups)) return;
      }
      return owned() && proof.current() ? proof : undefined;
    },
  };
}
