import type { ConversationSubmittedInput } from '../../ragConversation/conversationSubmittedInput';
import {
  date,
  type setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';

const syntheticHash: `sha256:${string}` = `sha256:${'a'.repeat(64)}`;

function ocrInput(
  requestId: string,
  sourceId: string,
  question = 'Synthetic attachment question',
): ConversationSubmittedInput {
  return {
    schemaVersion: 1,
    inputRevision: 1,
    sessionId: 'selected',
    requestId,
    question,
    ocr: {
      providerId: 'synthetic-provider',
      modelId: 'synthetic-model',
      recipient: 'synthetic-recipient',
      remoteProcessing: false,
      consentScope: {
        purpose: 'conversation',
        policyVersion: '1',
        dataCategories: ['document_ocr'],
      },
      source: { id: sourceId, contentHash: syntheticHash },
      deletionGeneration: 1,
      sections: [
        {
          id: 'sec-1',
          text: 'Synthetic OCR text',
          startOffset: 0,
          endOffset: 18,
          pageNumber: 1,
        },
      ],
    },
  };
}

/** A Disease Possibility answer to a question that was sent with a photo. */
export async function saveAttachmentPossibility(
  f: Awaited<ReturnType<typeof setup>>,
  id: string,
  sourceId: string,
  question = 'Synthetic attachment question',
  answer = 'Synthetic attachment-backed answer',
) {
  const submittedInput = ocrInput(id, sourceId, question);
  await f.storage.startRequest({
    id,
    sessionId: 'selected',
    sessionVersion: 0,
    question,
    createdAt: date,
    submittedInput,
  });
  await f.storage.append({
    id,
    sessionId: 'selected',
    createdAt: date,
    question,
    answer,
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    status: 'complete',
    entryIntent: 'possibilities',
    submittedInput,
    sources: [],
    citations: [],
  });
}
