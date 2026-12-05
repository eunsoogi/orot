import type { SqlDatabase } from '@orot/storage';
import { withMedicalDocumentContext } from '../generatedReports/medicalDocumentReportContext';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { isConversationPhotoSource } from '../conversationTools/conversationArtifactSources';
import {
  isPeriodSummarySource,
  type SavedSummarySource,
} from '../diseaseHypotheses/savedSummaries';

/** A Disease Possibility answer stores its imported-document names and
 * notices when it is saved; every other output is stored unchanged. Documents
 * imported after this save cannot be known here and are never looked up at
 * display. */
export async function withPossibilityDocuments(
  database: SqlDatabase,
  serialized: string,
): Promise<string> {
  const decoded = decodeConversationArtifact(serialized);
  if (decoded?.entryIntent !== 'possibilities' || decoded.medicalDocuments)
    return serialized;
  // A period-scoped answer explains documents dated outside its period.
  const period = decoded.sources
    .filter(
      (source): source is SavedSummarySource =>
        !isConversationPhotoSource(source),
    )
    .find(isPeriodSummarySource);
  const stored = await withMedicalDocumentContext(
    database,
    decoded,
    period?.scope.window,
  );
  return stored === decoded ? serialized : JSON.stringify(stored);
}
