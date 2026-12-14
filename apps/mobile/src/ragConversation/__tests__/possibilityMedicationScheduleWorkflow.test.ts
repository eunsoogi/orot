import {
  administrative,
  intake,
  metadata,
  setup,
  symptom,
} from '../testSupport/possibilityEvidenceWorkflow';
import { restoreConversationTask } from '../conversationTaskVersions';
import { ragConversationTask } from '../task';
import { t } from '../../i18n';
import {
  answer,
  input,
} from '../testSupport/structuredPossibilityReportFixture';

test.each([
  administrative,
  {
    ...answer,
    observations: '시간표에 남겨 둔 알림이 그 상태를 가리켜요.',
    explanations: '복약 달력에 적힌 시간대가 이쪽을 더 의심하게 해요.',
    nextSteps: '앱에서 등록한 알림 간격을 더 모아 주세요.',
  },
])(
  'renders exact cited symptom instead of any unsupported schedule paraphrase',
  async output => {
    const f = setup([symptom, metadata], [symptom.evidenceId], output);
    expect(await f.result).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining(
        '사용자가 기록한 증상: “합성 증상이 있었어요.”',
      ),
      citations: [
        expect.objectContaining({ evidenceId: f.items[0]!.evidenceId }),
      ],
    });
    const result = await f.result;
    expect(result).not.toMatchObject({
      answer: expect.stringMatching(/시간표|시간대|알림 간격|일정을 더/u),
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
  },
);

test('retains exact cited symptom and explicitly observed intake beside administrative metadata', async () => {
  const f = setup(
    [symptom, metadata, intake],
    [symptom.evidenceId, intake.evidenceId],
    {
      ...answer,
      evidence: '등록된 복용 일정은 참고 정보예요.',
    },
  );
  const result = await f.result;
  expect(result).toMatchObject({
    status: 'answer',
    answer: expect.stringContaining(
      t('ragConversation.possibilityBoundIntake'),
    ),
    citations: [
      expect.objectContaining({ evidenceId: f.items[0]!.evidenceId }),
      expect.objectContaining({ evidenceId: f.items[2]!.evidenceId }),
    ],
  });
  expect(result).not.toMatchObject({
    answer: expect.stringContaining('등록된 복용 일정'),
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
  const current = ragConversationTask.validateResult(result, request, [
    symptom,
  ]);
  expect(current).toMatchObject({
    status: 'valid',
    value: { answer: expect.stringContaining('합성 증상이 있었어요.') },
  });
});

test('direct measurements and encounter notes remain distinct observed sources', async () => {
  const measurement = {
    ...symptom,
    evidenceId: 'synthetic-observation',
    locator: {
      kind: 'local_record',
      recordKind: 'health_observation',
      recordId: 'synthetic-observation',
    },
    content:
      'health_observation: {"observationKind":"measurement","concept":"body_mass","value":{"kind":"quantity","amount":68,"unit":"kg"}}\nsourceSemantics: {"synthetic":true}',
  };
  const visit = {
    ...symptom,
    evidenceId: 'synthetic-encounter',
    locator: {
      kind: 'local_record',
      recordKind: 'encounter',
      recordId: 'synthetic-encounter',
    },
    content:
      'encounter: {"summary":"합성 진료 메모","calendarEventIdentifier":"must-not-display"}',
  };
  const f = setup(
    [measurement, visit, metadata],
    [measurement.evidenceId, visit.evidenceId],
    administrative,
  );
  const result = await f.result;
  expect(result).toMatchObject({
    status: 'answer',
    answer: expect.stringMatching(/68 kg[\s\S]*합성 진료 메모/u),
    citations: [
      expect.objectContaining({ evidenceId: f.items[0]!.evidenceId }),
      expect.objectContaining({ evidenceId: f.items[1]!.evidenceId }),
    ],
  });
  expect(result).not.toMatchObject({
    answer: expect.stringMatching(/must-not-display|일정을 더/u),
  });
});
