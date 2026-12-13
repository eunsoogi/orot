import { setup } from '../testSupport/possibilityEvidenceWorkflow';
import { restoreConversationTask } from '../conversationTaskVersions';
import { ragConversationTask } from '../task';
import type { EvidenceItem } from '@orot/agent-runtime';
import { t } from '../../i18n';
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

// A registered ID of "record" also redacts the "records" key. Keep that
// synthetic collision separate from intact projections with a unique ID.
const uniqueSymptom = { ...symptom, sourceId: 'synthetic-unique-symptom' };
const reminders = dosePage('snoozed', 'not_logged');
const mixed = dosePage('snoozed', 'taken');
const unsupported = '등록된 일정에 따라 오전 8시에 약을 복용했어요.';
const scheduled = '오전 7시에 약을 복용했어요.';
test.each<[string, EvidenceItem[], EvidenceItem, string]>([
  ['symptom alone', [symptom], symptom, unsupported],
  ['uncited registration', [symptom, metadata], symptom, unsupported],
  ['uncited reminder', [symptom, reminder], symptom, unsupported],
  ['uncited page', [symptom, reminders], symptom, unsupported],
  ['synthetic key collision', [symptom, reminders], reminders, unsupported],
  ['mixed page with key collision', [symptom, mixed], mixed, scheduled],
  ['mixed page with intact keys', [uniqueSymptom, mixed], mixed, scheduled],
])(
  'rejects an unsupported intake statement: %s',
  async (_, rows, cited, explanations) => {
    const f = setup(rows, [cited.evidenceId], { ...answer, explanations });
    if (cited === mixed || cited === reminders)
      expect(f.items[1]?.content === cited.content).toBe(
        rows[0] === uniqueSymptom,
      );
    expect(await f.result).toEqual({
      status: 'answer',
      answer: t('ragConversation.possibilityUnverifiedIntake'),
      citations: [],
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
  },
);

test.each([
  '오전 8시에 약을 복용했어요.',
  '오전 7시는 예약 시각이며 오전 8시에 약을 복용했어요.',
])('preserves the actual event time: %s', async explanations => {
  const f = setup([uniqueSymptom, mixed], [mixed.evidenceId], {
    ...answer,
    explanations,
  });
  expect(await f.result).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining(explanations),
    citations: [
      expect.objectContaining({ evidenceId: f.items[1]!.evidenceId }),
    ],
  });
});

test('a symptom report without an intake assertion still keeps its citation', async () => {
  const f = setup([symptom, metadata], [symptom.evidenceId]);
  expect(await f.result).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining(answer.explanations),
    citations: [
      expect.objectContaining({ evidenceId: f.items[0]!.evidenceId }),
    ],
  });
});

test('restores the earlier clinical relevance validator for saved v71 reports', () => {
  const saved = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '71',
  });
  expect(saved?.taskVersion).toBe('71');
  const value = {
    answerKind: 'grounded',
    answer: { ...answer, explanations: unsupported },
  };
  expect(saved?.validateResult(value, input, [record]).status).toBe('valid');
  expect(
    ragConversationTask.validateResult(value, input, [record]).status,
  ).toBe('needs_clarification');
});

test('an uncited medication registration cannot supply possibility support alongside a cited symptom', async () => {
  const f = setup([symptom, metadata], [symptom.evidenceId], administrative);
  expect(await f.result).toEqual({
    status: 'answer',
    answer: t('ragConversation.possibilityAdministrativeCitation'),
    citations: [],
  });
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test('a medication schedule as attributed context does not suppress genuine cited symptoms or intake', async () => {
  const f = setup(
    [symptom, metadata, intake],
    [symptom.evidenceId, intake.evidenceId],
    {
      ...answer,
      observations: '등록된 복용 일정은 참고 정보예요.',
      evidence: '등록된 복용 일정이 질병 가능성을 뒷받침하지 않아요.',
    },
  );
  expect(await f.result).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining('등록된 복용 일정은 참고 정보예요.'),
    citations: [
      expect.objectContaining({ evidenceId: f.items[0]!.evidenceId }),
      expect.objectContaining({ evidenceId: f.items[2]!.evidenceId }),
    ],
  });
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test('restoring v72 keeps its original validation and exact model-facing request', () => {
  const legacy = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '72',
  });
  if (!legacy) throw new Error('Expected the previous report contract');
  const request = {
    ...input,
    evidence: { ...input.evidence, items: [symptom, metadata] },
  };
  const result = { answerKind: 'grounded', answer: administrative } as const;
  expect(legacy.createMessages(request)).toEqual(
    ragConversationTask.createMessages(request),
  );
  expect(legacy.systemPrompt).toBe(ragConversationTask.systemPrompt);
  expect(legacy.validateResult(result, request, [symptom]).status).toBe(
    'valid',
  );
  expect(
    ragConversationTask.validateResult(result, request, [symptom]),
  ).toEqual({
    status: 'needs_clarification',
    message: 'possibility_administrative_citation',
  });
});
