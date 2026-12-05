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
  if (value.entryIntent !== 'possibilities' || value.medicalDocuments)
    return value;
  // A period-scoped answer explains documents dated outside its period.
  const period = value.sources
    .filter(
      (source): source is SavedSummarySource =>
        !isConversationPhotoSource(source),
    )
    .find(isPeriodSummarySource);
  return withMedicalDocumentContext(database, value, period?.scope.window);
}
