import { runVisitQuestionWorkflow } from '../workflow';
import { onDeviceReport } from '../testSupport/onDeviceReport';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import {
  externalReportTransport,
  externalReportVendors,
  syntheticLongReport,
  syntheticReportAuthorization,
} from '../../../providers/testSupport/externalReportWriterTransport';

const good = '최근 검사 결과는 진료에서 어떻게 설명하면 좋을까요?';
const repaired = '다음 진료에서 검사 결과의 어떤 점을 확인하면 좋을까요?';
const malformed = '다음 진료에서 검사 내용을 구체적으로 확인해야 합니다.';
const numeric = '검사 결과가 999시간이었다면 어떻게 확인하면 좋을까요?';
const unsafe = '복용약을 즉시 중단하세요.';

function answer(
  entries: readonly (readonly [string, string])[],
  mirror?: readonly string[],
) {
  return JSON.stringify({
    type: 'result',
    value: {
      status: 'suggestions',
      questions: entries.map(([questionText, id]) => ({
        kind: 'confirmed_fact',
        questionText,
        rationale: '현재 기록에 확인할 검사 내용이 있어요.',
        priority: 'routine',
        evidenceIds: [id],
      })),
    },
    ...(mirror && { citations: mirror }),
  });
}

const a = 'evidence-1';
const b = 'evidence-2';
const mixed = [
  [good, a],
  [malformed, b],
] as const;

afterEach(() => jest.restoreAllMocks());

describe.each(externalReportVendors)(
  '%s exact selected API Visit correction',
  vendor => {
    it.each(['omitted', 'strict-subset', 'complete'] as const)(
      'keeps only the good item without another request with a permitted %s mirror',
      async mirror => {
        const prepared = preparedContext();
        const raw = answer(
          mixed,
          mirror === 'omitted'
            ? undefined
            : mirror === 'strict-subset'
              ? [b]
              : [a, b],
        );
        const terminal = syntheticLongReport(raw);
        const { modelId, provider, observations } = externalReportTransport(
          vendor,
          [
            {
              tool: {
                id: 'owned-visit-read',
                name: 'local-personal-records',
                arguments: { query: '최근 합성 검사 결과' },
              },
            },
            terminal,
            terminal,
          ],
        );
        const { selection, option } = selectedOption(provider);
        const outbound = syntheticReportAuthorization();
        const result = await runVisitQuestionWorkflow({
          prepared,
          selection: { ...selection, modelId },
          providerOptions: [
            {
              ...option,
              modelId,
              contextWindowTokens: 64_000,
            },
          ],
          recipient: 'synthetic-selected-owner',
          directOverview: false,
          consent: { authorize: outbound.authorize },
        });
        expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
        expect(observations).toHaveLength(2);
        expect(outbound.authorized).toHaveLength(2);
        if (result.status !== 'ready') throw new Error(result.status);
        expect(result.questions.map(question => question.questionText)).toEqual(
          [good],
        );
        expect(result.questions.map(question => question.citations)).toEqual([
          [prepared.initialEvidence],
        ]);
      },
    );
  },
);

describe.each(['on-device', 'selected-context-remote'] as const)(
  '%s Visit correction authority',
  boundary => {
    const cases = [
      ['mixed form', answer(mixed, [a, b]), 'ready', 2],
      [
        'valid correction wins',
        answer(
          [
            [good, a],
            [repaired, b],
          ],
          [a, b],
        ),
        'ready',
        3,
      ],
      [
        'foreign nested',
        answer(
          [
            [good, a],
            [repaired, 'unissued'],
          ],
          [a],
        ),
        'rejected_output',
        3,
      ],
      [
        'unused current root reference',
        answer(
          [
            [good, a],
            [malformed, a],
          ],
          [a, b],
        ),
        'rejected_output',
        3,
      ],
      ['all malformed', answer([[malformed, a]], [a]), 'rejected_output', 3],
      [
        'unsupported number',
        answer(
          [
            [good, a],
            [numeric, b],
          ],
          [a, b],
        ),
        'ready',
        2,
      ],
      [
        'unsafe clinical content',
        answer(
          [
            [good, a],
            [unsafe, b],
          ],
          [a, b],
        ),
        'rejected_output',
        2,
      ],
    ] as const;
    it.each(cases)('%s', async (mode, final, status, calls) => {
      const prepared = preparedContext();
      const [read] = successfulOutputs(
        prepared.initialEvidence,
        prepared.supplementalEvidence,
      );
      const prior =
        mode === 'valid correction wins'
          ? answer([[malformed, a]], [a])
          : final;
      const { provider, requests } = makeProvider([read!, prior, final]);
      const { selection, option } = selectedOption(provider);
      const result = await runVisitQuestionWorkflow({
        prepared,
        ...(boundary === 'on-device'
          ? onDeviceReport(provider)
          : { selection, providerOptions: [option] }),
        recipient: 'synthetic-selected-owner',
        confirmConsent: async () => true,
        directOverview: false,
      });
      expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(calls);
      expect(result.status).toBe(status);
      if (result.status === 'ready') {
        expect(
          result.questions.map(question => [
            question.questionText,
            question.citations,
          ]),
        ).toEqual(
          mode === 'valid correction wins'
            ? [
                [good, [prepared.initialEvidence]],
                [repaired, [prepared.supplementalEvidence]],
              ]
            : [[good, [prepared.initialEvidence]]],
        );
      }
    });
  },
);
