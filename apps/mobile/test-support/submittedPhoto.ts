import type {
  ConversationOcrTransmission,
  ConversationSubmittedInput,
} from '../src/ragConversation/conversationSubmittedInput';

type PhotoOverrides = Partial<
  Pick<
    ConversationOcrTransmission,
    'source' | 'sections' | 'deletionGeneration' | 'remoteProcessing'
  >
>;

/** Create a new request and consent scope for each restore or checkpoint. */
export function submittedPhoto(
  overrides: PhotoOverrides = {},
): ConversationSubmittedInput {
  return {
    schemaVersion: 1,
    inputRevision: 1,
    sessionId: 'session',
    requestId: 'request',
    question: '',
    ocr: {
      providerId: 'provider',
      modelId: 'model',
      recipient: 'recipient',
      remoteProcessing: false,
      consentScope: {
        purpose: 'conversation',
        policyVersion: 'v1',
        dataCategories: ['ocr'],
      },
      source: {
        id: '12345678-1234-4234-8234-123456789abc',
        contentHash: `sha256:${'a'.repeat(64)}`,
      },
      deletionGeneration: 0,
      sections: [
        { id: 'section', text: 'synthetic', startOffset: 0, endOffset: 9 },
      ],
      ...overrides,
    },
  };
}
