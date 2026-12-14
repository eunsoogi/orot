import { appDataReads } from '../../conversationTools/appDataReads';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { MEDICAL_DOCUMENT_USE_GUIDANCE } from '../../healthEvidence/medicalDocumentGuidance';
import { createLocalEvidenceSearchTool } from './evidenceSearchTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { loadFeatureEvidenceSnapshot } from './featureEvidenceSnapshot';
import type { AiFeatureLocalData } from './localData';

/**
 * Keeps the SQL page order (query-word score, then exam date, date-unknown
 * last). A broad request shares no words with an excerpt, so a lexical or
 * vector re-rank could drop every excerpt; the page is already bounded.
 */
const sqlPageOrder = {
  search: async <T>(_query: string, chunks: readonly T[], limit?: number) =>
    chunks.slice(0, limit ?? chunks.length).map((chunk, index) => ({
      chunk,
      score: 1 / (index + 1),
      lexicalRank: index + 1,
      vectorRank: null,
    })),
};

/**
 * Excerpts (pages, not documents) one read may return. It matches the SQL
 * browse page and the runtime's default per-search evidence limit (8); the
 * run's own `resultLimit` still applies when it is lower. The page takes each
 * document's best excerpt first, so up to this many documents are each read.
 */
export const CONVERSATION_DOCUMENT_READ_LIMIT = 8;

/** Same durable ID as the Health Record Summary document tool; one tool per run. */
export const CONVERSATION_DOCUMENT_TOOL_ID = appDataReads.documents;

/**
 * How a date-unknown document may be used. The exam date is only what the
 * user confirmed (see medicalDocumentExamDate); an import time or a photo's
 * capture time is never an exam date, so such an excerpt cannot be placed in
 * a period and must stay out of period figures, averages and trends.
 */
export const DATE_UNKNOWN_DOCUMENT_GUIDANCE =
  'An excerpt whose examDateStatus is unknown is date-unknown evidence: present it separately as date unknown, never place it inside a period, and never use it in a period figure, average, comparison or trend. A date printed in the excerpt text is document text, not a confirmed exam date. ';

/**
 * Conversation read of imported medical documents (checkup results, and
 * photographed or scanned reports such as HEIC or JPG photos).
 *
 * The personal-record search admits a document only when a query word appears
 * in its text or distinctive title, which a broad request such as a Disease
 * Possibility report cannot satisfy: the model does not know a photo's OCR
 * words, and a photo's title (`사진.heic`) is shared and too short to name.
 * This read is restricted to imported documents and returns a bounded page of
 * current excerpts: each document's best excerpt first (ranked by the query,
 * then by confirmed exam date, date-unknown last), then further pages. Every excerpt keeps its app-authored header
 * (title, examDate or examDateStatus unknown, importedAt), and it passes the
 * same run consent, source scope and current-source revalidation as every
 * other local tool; nothing here widens the run's allowed scope.
 */
export function createConversationDocumentTool(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
): EvidenceSearchTool {
  const tool = createLocalEvidenceSearchTool({
    id: CONVERSATION_DOCUMENT_TOOL_ID,
    sourceKind: 'personal_record',
    maxResults: CONVERSATION_DOCUMENT_READ_LIMIT,
    registry,
    rag: sqlPageOrder,
    loadSnapshot: (query, request) =>
      loadFeatureEvidenceSnapshot(
        data,
        registry,
        request.signal,
        query,
        {
          selection: 'medical_documents',
          documentBrowse: true,
          ...(request.allowedScope.sourceIds
            ? {
                sourceIds: registry.localSourceIds(
                  request.allowedScope.sourceIds,
                ),
              }
            : {}),
          ...(request.allowedScope.timeRange
            ? { timeRange: request.allowedScope.timeRange }
            : {}),
        },
        true,
      ),
  });
  return {
    ...tool,
    description:
      'Read medical documents the user imported, such as checkup results and photographed or scanned reports. ' +
      'Unlike the personal-record search, the query does not need to contain words from the document: it returns one excerpt from each imported document first (up to 8 excerpts), ordered by the query and then by exam date. ' +
      'For a disease possibility report call it once alongside the health records, and when the user asks about their imported documents. ' +
      'Each excerpt is a medical_document object giving its title, the user-confirmed examDate or examDateStatus unknown, importedAt, and the excerpt lines. ' +
      DATE_UNKNOWN_DOCUMENT_GUIDANCE +
      MEDICAL_DOCUMENT_USE_GUIDANCE,
  };
}
