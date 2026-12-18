import {
  readPossibilityOriginal,
  storePossibilityOriginal,
} from '../../conversationTools/possibilityOriginalReceipt';
import { t } from '../../i18n';
import {
  intake,
  metadata,
  setup,
  symptom,
} from '../testSupport/possibilityEvidenceWorkflow';
import {
  answer,
  input,
} from '../testSupport/structuredPossibilityReportFixture';

const unverifiedTime = '오후 4시 19분에 약을 복용했어요.';
const dependent = '이 시각이 맞다면 기록된 불편함과 시점이 겹쳐요.';
const invented = '이 복용 기록에 의존하는 설명이에요.';
const cautious = {
  ...answer,
  observations: '직접 기록한 불편함을 검토했어요.',
  explanations: unverifiedTime + ' ' + dependent,
  evidence: invented,
  nextSteps: dependent,
};

test('keeps independently attributed observation, never a medication-dependent report section', async () => {
  const f = setup([symptom, metadata], [symptom.evidenceId], cautious);
  expect(f.items).toHaveLength(2);
  const report = await f.result;
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect(report).toMatchObject({
    status: 'answer',
    citations: [
      expect.objectContaining({
        sourceId: f.items[0]!.sourceId,
        evidenceId: f.items[0]!.evidenceId,
        evidenceRevision: f.items[0]!.evidenceRevision,
      }),
    ],
  });
  if (report.status !== 'answer') throw Error('Missing grounded report.');
  const receipt = storePossibilityOriginal(report, input.request, true);
  const original = readPossibilityOriginal(receipt, report.answer);
  expect(original?.sections).toEqual([
    t('ragConversation.possibilityBoundSymptom', {
      quote: '합성 증상이 있었어요.',
    }),
    t('ragConversation.possibilityBoundNoFinding'),
    t('ragConversation.possibilityBoundEvidence'),
    t('ragConversation.possibilityBoundUnknowns'),
    t('ragConversation.possibilityBoundVisit'),
  ]);
  expect(report.answer).not.toContain(unverifiedTime);
  expect(report.answer).not.toContain(dependent);
  expect(report.answer).not.toContain(invented);
});

test.each([
  { name: 'administrative-only reference', ref: metadata },
  { name: 'mixed exact clinical and administrative citations', ref: metadata },
  { name: 'dose without independently reportable symptoms', ref: intake },
])('does not rebind or save $name', async ({ name, ref }) => {
  const citations = name.startsWith('mixed')
    ? [symptom.evidenceId, ref.evidenceId]
    : [ref.evidenceId];
  const f = setup([symptom, ref], citations, cautious);
  const result = await f.result;
  expect(result).toEqual({
    status: 'answer',
    answer: t('ragConversation.possibilityUnverifiedIntake'),
    citations: [],
  });
  if (result.status === 'answer')
    expect(storePossibilityOriginal(result, input.request)).toBeUndefined();
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test.each([
  'symptom_entry: {"description":null}',
  'symptom_entry: {"description":"오전 3시 11분에 투약했어요."}',
])(
  'cannot save an unusable or still unsupported source projection',
  async content => {
    const f = setup([{ ...symptom, content }], [symptom.evidenceId], cautious);
    expect(await f.result).toEqual({
      status: 'answer',
      answer: t('ragConversation.possibilityUnverifiedIntake'),
      citations: [],
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
  },
);
