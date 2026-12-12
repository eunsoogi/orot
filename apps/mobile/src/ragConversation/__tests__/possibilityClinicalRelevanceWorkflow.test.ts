import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { restoreConversationTask } from '../conversationTaskVersions';
import { ragConversationTask } from '../task';
import type { EvidenceItem } from '@orot/agent-runtime';
import { t } from '../../i18n';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input,
  record,
} from '../testSupport/structuredPossibilityReportFixture';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: async () => ({
    listDeletedSourceReferenceIds: async () => [],
    get: async () => null,
    hasStoredRecordId: async () => true,
  }),
}));

const metadata: EvidenceItem = {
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
const symptom: EvidenceItem = {
  ...record,
  evidenceId: 'synthetic-symptom',
  locator: {
    kind: 'local_record',
    recordKind: 'symptom_entry',
    recordId: 'synthetic-symptom',
  },
  content: 'symptom_entry: {"description":"합성 증상이 있었어요."}',
};
const intake: EvidenceItem = {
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
const administrative = {
  ...answer,
  evidence: '등록된 복용 일정이 질병 가능성을 뒷받침해요.',
  nextSteps: '앱에 표시된 복용 일정을 더 수집하세요.',
};

const reminder: EvidenceItem = {
  ...intake,
  evidenceId: 'synthetic-reminder',
  locator: {
    kind: 'local_record',
    recordKind: 'dose_event',
    recordId: 'synthetic-reminder',
  },
  content:
    'dose_event: {"eventKind":"observed","observationStatus":"snoozed","scheduledAt":"2026-10-01T08:00:00Z"}',
};
function dosePage(...statuses: string[]): EvidenceItem {
  return {
    ...record,
    sourceId: 'synthetic-dose-window-source',
    evidenceId: 'synthetic-dose-window',
    locator: {
      kind: 'health_context_period',
      version: 1,
      topic: 'medications',
      window: {
        fromInclusive: '2026-10-01T00:00:00Z',
        toExclusive: '2026-10-02T00:00:00Z',
        timeZone: 'UTC',
        doseHistory: { page: 0, pageSize: 20 },
      },
    },
    content:
      'health_context: ' +
      JSON.stringify({
        topic: 'medications',
        doseHistory: {
          records: statuses.map(observationStatus => ({
            medicationName: 'Synthetic medication',
            eventKind: 'observed',
            observationStatus,
            effectiveAt: '2026-10-01T08:00:00Z',
            scheduledAt: '2026-10-01T07:00:00Z',
          })),
          hasMore: false,
        },
      }),
  };
}

function setup(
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

test.each([metadata, reminder, dosePage('snoozed', 'not_logged')])(
  'administrative-only records produce a symptom clarification (%#)',
  async row => {
    const f = setup([row], [row.evidenceId], administrative);
    expect(await f.result).toEqual({
      status: 'answer',
      answer: t('ragConversation.possibilityClinicalClarification'),
      citations: [],
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.generate.mock.calls)).toContain(
      f.items[0]!.evidenceId,
    );
  },
);

test('administrative metadata cannot escape as a coded citation alongside actual symptoms', async () => {
  const f = setup(
    [symptom, metadata],
    [symptom.evidenceId, metadata.evidenceId],
    administrative,
  );
  expect(await f.result).toEqual({
    status: 'answer',
    answer: t('ragConversation.possibilityAdministrativeCitation'),
    citations: [],
  });
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test('retains every source in the routed request and allows a symptom with actual intake', async () => {
  const f = setup(
    [symptom, metadata, intake],
    [symptom.evidenceId, intake.evidenceId],
  );
  expect((await f.result).status).toBe('answer');
  expect(JSON.stringify(f.generate.mock.calls)).toContain(
    f.items[1]!.evidenceId,
  );
});

test('v70 checkpoints do not adopt v71 output instructions or reclassify saved material', () => {
  const legacy = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '70',
  });
  expect(legacy?.taskVersion).toBe('70');
  expect(legacy?.systemPrompt).toBe(ragConversationTask.systemPrompt);
  expect(legacy?.createMessages(input)).not.toEqual(
    ragConversationTask.createMessages(input),
  );
  expect(legacy?.citationsCoverResult).toBeUndefined();
});

test('a typed dose page with actual intake remains eligible despite a reminder on the same page', async () => {
  const page = dosePage('snoozed', 'taken');
  const f = setup(
    [symptom, page, metadata],
    [symptom.evidenceId, page.evidenceId],
  );
  expect(await f.result).toMatchObject({
    status: 'answer',
    citations: [
      expect.objectContaining({ evidenceId: f.items[0]!.evidenceId }),
      expect.objectContaining({ evidenceId: f.items[1]!.evidenceId }),
    ],
  });
  expect(f.generate).toHaveBeenCalledTimes(1);
});
