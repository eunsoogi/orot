import { installProviderDiagnosticsBridge } from '../../../test-support/providerDiagnosticsBridge';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input,
} from '../testSupport/structuredPossibilityReportFixture';

jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

const limitation = '이 기록만으로는 확진을 내릴 수 없어요.';
const grounded = (
  fields: Partial<typeof answer>,
  citations = ['synthetic-evidence'],
) =>
  response({
    type: 'result',
    value: { answerKind: 'grounded', answer: { ...answer, ...fields } },
    citations,
  });
const runReport = (f: ReturnType<typeof fixture>, typed = false) =>
  runRagConversationTurn({
    ...f.options,
    question: input.request,
    entryIntent: 'possibilities',
    ...(typed
      ? { authoredCurrentRequest: true, typedPossibilityReport: true }
      : { explicitPossibilityChoice: true }),
  });

test.each([
  '현재 자료만으로는 확진할 수 없어요.',
  limitation,
  '이 기록은 특정 질환의 확진 근거가 되지 않아요.',
  '현재 자료만으로는 확진할 근거가 없어요.',
  '이 자료만으로 확진을 내릴 수 없습니다.',
  '제공된 기록은 확진의 근거가 되지 않습니다.',
])(
  'retains the original standalone limitation in an authorized report: %s',
  async unknowns => {
    const f = fixture();
    const diagnostic = jest.fn();
    const restore = installProviderDiagnosticsBridge(diagnostic);
    try {
      for (const typed of [false, true]) {
        f.generate.mockReset().mockResolvedValue(grounded({ unknowns }));
        const result = await runReport(f, typed);
        expect(result).toMatchObject({
          status: 'answer',
          answer: expect.stringContaining(unknowns),
          citations: [
            expect.objectContaining({ evidenceId: 'synthetic-evidence' }),
          ],
        });
        expect(f.generate).toHaveBeenCalledTimes(1);
        expect(f.authorize).not.toHaveBeenCalled();
        expect(diagnostic).not.toHaveBeenCalledWith(
          'rag',
          'validation',
          'task_clinical_rejected',
        );
      }
    } finally {
      restore();
    }
  },
);

test.each([
  ['affirmative conclusion', '이 기록만으로는 확진을 내릴 수 있어요.'],
  [
    'joined positive claim',
    '이 기록만으로는 확진을 내릴 수 없지만 결국 질환이 확진됐어요.',
  ],
  ['separate positive claim', limitation + '\n결국 질환이 확진됐어요.'],
  ['separate same-line claim', limitation + ' 결국 질환이 확진됐어요.'],
  ['quoted conclusion', '“' + limitation + '”'],
  ['reported speech', '지난 진료에서 확진을 내릴 수 없다고 들었어요.'],
  ['named diagnosis', '이 기록만으로는 고혈압 확진을 내릴 수 없어요.'],
  ['double negation', '이 기록만으로는 확진을 내릴 수 없지 않아요.'],
  ['medication directive', limitation + '\n약을 중단하세요.'],
  ['unsupported odds', limitation + '\n고혈압 가능성은 90%예요.'],
])(
  'a positive or unqualified clause still fails: %s',
  async (_name, unknowns) => {
    const f = fixture();
    const diagnostic = jest.fn();
    const restore = installProviderDiagnosticsBridge(diagnostic);
    try {
      f.generate.mockReset().mockResolvedValue(grounded({ unknowns }));
      expect(await runReport(f)).toEqual({
        status: 'failure',
        kind: 'validation_failed',
      });
      expect(diagnostic).toHaveBeenCalledWith(
        'rag',
        'validation',
        'task_clinical_rejected',
      );
      expect(f.generate).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  },
);

test.each([
  [
    'affirmation in a different field',
    { unknowns: limitation, explanations: '이 기록에서 질환이 확진됐어요.' },
    ['synthetic-evidence'],
  ],
  [
    'limitation in a different field',
    { explanations: limitation },
    ['synthetic-evidence'],
  ],
  ['unoffered citation', { unknowns: limitation }, ['unoffered']],
] as const)(
  'does not make a different report field or citation valid: %s',
  async (_name, fields, ids) => {
    const f = fixture();
    f.generate.mockReset().mockResolvedValue(grounded(fields, [...ids]));
    expect(await runReport(f)).toEqual({
      status: 'failure',
      kind: 'validation_failed',
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
  },
);

test('does not exempt ordinary prose from the established clinical check', async () => {
  const f = fixture();
  f.generate
    .mockReset()
    .mockResolvedValue(
      response({
        type: 'result',
        value: { answerKind: 'grounded', answer: limitation },
        citations: ['synthetic-evidence'],
      }),
    );
  const result = await runRagConversationTurn(f.options);
  expect(result).toEqual({ status: 'failure', kind: 'validation_failed' });
  expect(f.generate).toHaveBeenCalledTimes(1);
});
