import { runVisitQuestionWorkflow } from '../workflow';
import { visitQuestionToolOffer } from '../visitToolOffer';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import {
  expectReportStagesUsingProviderDefault,
  externalReportTransport,
  externalReportVendors,
  syntheticLongReport,
  syntheticReportAuthorization,
} from '../../../providers/testSupport/externalReportWriterTransport';

afterEach(() => jest.restoreAllMocks());

const offered = visitQuestionToolOffer(true).offered.length;

/** Exercise selected external report dispatch, not a direct decoder or a mock provider result. */
describe.each(externalReportVendors)('%s selected Visit Questions', vendor => {
  test.each([
    ['owned partial mirror', 'ready', undefined],
    ['invalid structured reply', 'unavailable', 'malformed_response'],
  ] as const)('%s', async (mode, expected, code) => {
    const prepared = preparedContext();
    const [, completed] = successfulOutputs(
      prepared.initialEvidence,
      prepared.supplementalEvidence,
      prepared.evidence.batch,
    );
    const result = JSON.parse(completed!);
    result.value.questions[0].evidenceIds = ['evidence-1'];
    const terminal = syntheticLongReport(
      mode === 'invalid structured reply' ? '{' : JSON.stringify(result),
    );
    const { modelId, provider, observations } = externalReportTransport(
      vendor,
      [
        {
          tool: {
            id: 'owned-synthetic-visit-read',
            name: 'local-personal-records',
            arguments: { query: '최근 합성 검사 결과' },
          },
        },
        terminal,
      ],
    );
    const { selection, option } = selectedOption(provider);
    const outbound = syntheticReportAuthorization();
    const review = await runVisitQuestionWorkflow({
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
      directOverview: true,
      consent: { authorize: outbound.authorize },
    });
    expectReportStagesUsingProviderDefault({
      vendor,
      observations,
      authorized: outbound.authorized,
      phases: [{ offered }, { offered }],
    });
    expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
    expect(review.status).toBe(expected);
    if (mode === 'owned partial mirror') {
      if (review.status !== 'ready') throw new Error(review.status);
      expect(review.questions.map(question => question.citations)).toEqual([
        [prepared.initialEvidence],
        [prepared.supplementalEvidence],
        [prepared.supplementalEvidence],
      ]);
    } else {
      expect(review).toMatchObject({ providerErrorCode: code });
      expect(review).not.toHaveProperty('questions');
      expect(JSON.stringify(review)).not.toContain(
        'synthetic private wire error',
      );
    }
  });
});

test('the ordinary portable Visit codec also derives the same authorized source once', async () => {
  const prepared = preparedContext();
  const [call, completed] = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
    prepared.evidence.batch,
  );
  const value = JSON.parse(completed!);
  delete value.citations;
  const { provider, requests } = makeProvider([call!, JSON.stringify(value)]);
  const { selection, option } = selectedOption(provider);
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection,
    providerOptions: [option],
    confirmConsent: async () => true,
    recipient: 'synthetic-selected-account',
  });
  if (result.status !== 'ready') throw new Error(result.status);
  expect(result.questions.map(question => question.citations)).toEqual(
    Array.from({ length: 3 }, () => [prepared.supplementalEvidence]),
  );
  expect(requests).toHaveLength(2);
});
