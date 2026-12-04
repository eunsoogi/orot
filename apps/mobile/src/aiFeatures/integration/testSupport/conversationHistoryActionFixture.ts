import { conversationHistoryAction } from '../conversationHistoryAction';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';

export function conversationHistoryActionFixture(
  question = '그 내용을 건강 기록에 저장해줘',
  prior?: string[],
) {
  const saveConversationHistory = jest.fn(async () => 'saved');
  const recoverConversationHistory = jest.fn<
    Promise<string | undefined>,
    unknown[]
  >(async () => 'saved');
  const confirmHistorySave = jest.fn(async () => true);
  const source = '몇 년 전 수술을 받았던 것 같아요.';
  const entry = {
    id: 'evidence',
    sourceEntryId: 'saved',
    kind: 'note',
    text: source,
    effectiveDate: { status: 'unknown' },
    recordedAt: '2026-11-14T00:00:00Z',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  const getEvidence = jest.fn(async () => entry);
  const data = {
    saveConversationHistory,
    recoverConversationHistory,
    recoverConversationHistoryResult: async () => {
      const evidence = JSON.parse(JSON.stringify(entry));
      const id = await recoverConversationHistory();
      return id ? { id, evidence } : undefined;
    },
    manualHistory: { getEvidence },
  } as unknown as AiFeatureLocalData;
  const observer = {
    retentionSession: { id: 'session', version: 1 },
    retentionRequestId: 'request',
    retainedHistory: (prior ?? [source]).map((priorQuestion, i) => ({
      id: i ? `prior-${i}` : 'prior',
      question: priorQuestion,
    })),
    confirmHistorySave,
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const [action] = conversationHistoryAction({
    data,
    observer,
    registry,
    question,
    admittedQuestions: prior ?? [source],
  });
  return {
    entry,
    registry,
    getEvidence,
    action,
    source,
    confirmHistorySave,
    saveConversationHistory,
    recoverConversationHistory,
  };
}
