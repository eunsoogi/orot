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
