import { readStoredConversationPhoto } from '../ragConversation/conversationStoredPhotos';
import { ensureConversationArtifactSchema } from './conversationArtifactSchemaAdmission';
import { captureIndependentReadRevision } from './protectedReadRevision';
import {
  type PhotoPeriod,
  type ConversationPhotoSubmission,
  readConversationPhotoSubmissions,
} from './conversationStoredPhotoLinks';
import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import {
  canUseMedicalDocumentGeneration,
  currentMedicalDocumentGeneration,
} from '../medicalDocuments/medicalDocumentLifecycle';

/** A run owns one period, one archive and the original session versions. A
 * hidden session is terminal even if the user subsequently undoes the hide.
 * No image bytes are retained in this inventory or returned by a recheck. */
export async function openConversationPhotoReview(
  window: PhotoPeriod,
  current: () => boolean,
) {
  const period = { ...window };
  const generation = currentMedicalDocumentGeneration();
  const { openLocalAgentMemoryDatabase, isCurrentLocalAgentMemoryDatabase } =
    await import('./secureDatabase');
  if (!current()) return;
  const database = await openLocalAgentMemoryDatabase();
  const owned = () =>
    current() &&
    isCurrentLocalAgentMemoryDatabase(database) &&
    canUseMedicalDocumentGeneration(generation);
  if (!owned()) return;
  await ensureConversationArtifactSchema(database);
  const revision = captureIndependentReadRevision(database);
  if (!revision || !owned()) return;
  const groups = await readConversationPhotoSubmissions(database, period);
  if (!owned() || !revision.current()) return;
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
      return readStoredConversationPhoto(
        direct.lease,
        direct.reply,
        () => owned() && active(),
      ).catch(() => undefined);
    },
    /** The asynchronous proof also covers submission time, deletion and
     * visibility. The synchronous revision closes the gap through native
     * admission or publication. Unrelated writes between steps may settle. */
    async recheck() {
      if (!owned()) return;
      const proof = captureIndependentReadRevision(database);
      if (!proof) return;
      if (!revision.current()) {
        const now = await readConversationPhotoSubmissions(database, period);
        if (JSON.stringify(now) !== JSON.stringify(groups)) return;
      }
      return owned() && proof.current() ? proof : undefined;
    },
  };
}
