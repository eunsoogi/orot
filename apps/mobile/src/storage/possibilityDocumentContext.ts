import type { SqlDatabase } from '@orot/storage';
import { withMedicalDocumentContext } from '../generatedReports/medicalDocumentReportContext';
import type { ConversationArtifact } from './conversationArtifactCodec';
import { isConversationPhotoSource } from '../conversationTools/conversationArtifactSources';
import {
  isPeriodSummarySource,
  type SavedSummarySource,
} from '../diseaseHypotheses/savedSummaries';

/** A new Disease Possibility answer gets its imported-document names and
 * notices before it is appended, so the stored row is exactly the value its
 * revision is computed from; every other output is returned unchanged.
 * Documents imported after this save cannot be known here and are never
 * looked up at display. */
export async function withPossibilityDocuments(
  database: SqlDatabase,
  value: ConversationArtifact,
): Promise<ConversationArtifact> {
  if (!needsDocuments(value)) return value;
  // A period-scoped answer explains documents dated outside its period.
  const period = value.sources
    .filter(
      (source): source is SavedSummarySource =>
        !isConversationPhotoSource(source),
    )
    .find(isPeriodSummarySource);
  return withMedicalDocumentContext(database, value, period?.scope.window);
}

const needsDocuments = (value: ConversationArtifact) =>
  value.entryIntent === 'possibilities' && !value.medicalDocuments;

/** A new turn's storage whose append first fixes a Disease Possibility
 * answer's document context, then calls the owner's own append with that
 * value. Other answers go to the owner's append unchanged. */
export function withPossibilityDocumentAppend<
  S extends {
    append(
      value: ConversationArtifact,
      signal?: AbortSignal,
      expectedSessionVersion?: number,
      mediaCurrent?: () => boolean,
    ): Promise<void>;
    withPossibilityDocuments?(
      value: ConversationArtifact,
    ): Promise<ConversationArtifact>;
  },
>(storage: S): S {
  const add = storage.withPossibilityDocuments;
  if (!add) return storage;
  return {
    ...storage,
    append: (
      value: ConversationArtifact,
      signal?: AbortSignal,
      ...args: [expectedSessionVersion?: number, mediaCurrent?: () => boolean]
    ) =>
      needsDocuments(value)
        ? add(value).then(stored => storage.append(stored, signal, ...args))
        : storage.append(value, signal, ...args),
  };
}
