import type { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import { conversationToolDescriptions } from '../../conversationTools/conversationToolDeclarations';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { createLocalEvidenceSearchTool } from './evidenceSearchTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { loadFeatureEvidenceSnapshot } from './featureEvidenceSnapshot';
import type { AiFeatureLocalData } from './localData';

import { sqlPageOrder } from '../../conversationTools/evidenceSearchQuery';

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
  scopedRun?: ScopedHealthRun,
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
          ...(request.allowedScope.localDays
            ? { localDays: request.allowedScope.localDays }
            : {}),
        },
        true,
        scopedRun,
      ),
  });
  return {
    ...tool,
    description: conversationToolDescriptions[CONVERSATION_DOCUMENT_TOOL_ID],
  };
}
