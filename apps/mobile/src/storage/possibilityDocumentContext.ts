import type { SqlDatabase } from '@orot/storage';
import { withMedicalDocumentContext } from '../generatedReports/medicalDocumentReportContext';
import { decodeConversationArtifact } from './conversationArtifactCodec';

/** A Disease Possibility answer stores its imported-document names and
 * notices when it is saved; every other output is stored unchanged. */
export async function withPossibilityDocuments(
  database: SqlDatabase,
  serialized: string,
): Promise<string> {
  const decoded = decodeConversationArtifact(serialized);
  if (decoded?.entryIntent !== 'possibilities' || decoded.medicalDocuments)
    return serialized;
  const stored = await withMedicalDocumentContext(database, decoded);
  return stored === decoded ? serialized : JSON.stringify(stored);
}
