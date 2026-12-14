import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { runRagConversationTurn } from '../service';
import { fixture, response } from './conversationEnvelopeFixtures';
import type { EvidenceItem } from '@orot/agent-runtime';
import { answer, input, record } from './structuredPossibilityReportFixture';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => ({
    listDeletedSourceReferenceIds: async () => [],
    get: async () => null,
    hasStoredRecordId: async () => true,
  }),
}));

export const metadata: EvidenceItem = {
  ...record,
  evidenceId: 'synthetic-admin',
  locator: {
    kind: 'local_record',
    recordKind: 'medication_definition',
    recordId: 'synthetic-admin',
  },
  content:
    'medication_definition: {"displayText":"Synthetic item","hasSchedule":true}',
};
export const symptom: EvidenceItem = {
  ...record,
  evidenceId: 'synthetic-symptom',
  locator: {
    kind: 'local_record',
    recordKind: 'symptom_entry',
    recordId: 'synthetic-symptom',
  },
  content: 'symptom_entry: {"description":"합성 증상이 있었어요."}',
};
export const intake: EvidenceItem = {
  ...record,
  evidenceId: 'synthetic-intake',
  locator: {
    kind: 'local_record',
    recordKind: 'dose_event',
    recordId: 'synthetic-intake',
  },
  content:
    'dose_event: {"eventKind":"observed","observationStatus":"taken","scheduledAt":"2026-10-01T08:00:00Z"}',
};
export const administrative = {
  ...answer,
  evidence: '등록된 복용 일정이 질병 가능성을 뒷받침해요.',
  nextSteps: '앱에 표시된 복용 일정을 더 수집하세요.',
};

/** Use real local aliases and final citation validation with a scripted answer. */
export function setup(
  originals: EvidenceItem[],
  originalCitations: string[],
  output = answer,
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const items = originals.map(({ content, ...reference }) =>
    registry.add({
      reference,
      content,
      validate: async () => true,
      readSource: async () => ({ status: 'unavailable' }),
    }),
  );
  const citations = originalCitations.map(
    id =>
      items[originals.findIndex(item => item.evidenceId === id)]!.evidenceId,
  );
  const f = fixture();
  f.generate.mockReset().mockResolvedValue(
    response({
      type: 'result',
      value: { answerKind: 'grounded', answer: output },
      citations,
    }),
  );
  const chunks = items.map(item => ({
    id: item.evidenceId,
    text: item.content,
    metadata: { sourceId: item.sourceId, evidenceId: item.evidenceId },
  }));
  const result = runRagConversationTurn({
    ...f.options,
    question: input.request,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    workflow: {
      ...f.options.workflow,
      execution: {
        ...f.options.workflow.execution,
        allowedScope: { sourceKinds: ['personal_record'] },
      },
    },
    loadCurrentEvidence: async () => ({
      batch: {
        items,
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: [...new Set(items.map(item => item.sourceId))],
            returnedCount: items.length,
            resultLimit: items.length,
            gaps: [],
            truncated: false,
          },
        ],
        conflicts: [],
      },
      chunks: chunks as never,
    }),
    rag: {
      search: jest.fn(
        async () => chunks.map(chunk => ({ chunk, score: 1 })) as never,
      ),
    },
    resolveLocalEvidenceIdentity: ref => registry.resolve(ref),
  });
  return { result, generate: f.generate, items };
}
