import { pairRows } from '../../../test-support/pairRows';
import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import '../../../test-support/mocks/memoryDatabase';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { publicSearchToolDefinitions } from '../../aiFeatures/integration/publicSearchToolDefinitions';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import {
  localData,
  memoryRecord,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  createReportModel,
  reportRoutes,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import {
  staySilent,
  throughSilence,
  useVirtualTime,
} from '../../aiFeatures/integration/testSupport/silentReply';
import { createEuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { runRagConversationTurn } from '../service';

connectResponsesAccount();
beforeEach(() => useVirtualTime());
afterEach(() => jest.useRealTimers());

const literature = publicSearchToolDefinitions[1].id;
const publication = {
  id: '123',
  source: 'MED',
  title: 'Synthetic sleep study',
  authorString: 'Synthetic author',
  journalTitle: 'Synthetic journal',
  firstPublicationDate: '2025-01-01',
  dateOfRevision: '2025-01-02',
  abstractText:
    '<h4>Methods</h4>We included adults in this synthetic review.<h4>Results</h4>Short sleep was associated with obesity (pooled OR 1.40, 95% CI 1.27-1.55).<h4>Conclusions</h4>The certainty was limited.',
};

/** A summary of the publication that this request offered. */
function answer(body: string) {
  const revision = (name: string) =>
    new RegExp(`${name}[\\\\"]+:[\\\\"]+([^"\\\\]+)`).exec(body)?.[1];
  return JSON.stringify({
    type: 'result',
    value: {
      answerKind: 'grounded',
      answer: '',
      a2uiFrames: [],
      literature: [
        {
          evidenceId: 'MED:123',
          sourceRevision: revision('sourceRevision'),
          evidenceRevision: revision('evidenceRevision'),
          populationSpan: 'We included adults in this synthetic review.',
          resultSpan:
            'Short sleep was associated with obesity (pooled OR 1.40, 95% CI 1.27-1.55).',
          statisticSpan: 'pooled OR 1.40, 95% CI 1.27-1.55',
          limitationSpan: 'The certainty was limited.',
          measure: 'odds_ratio',
          value: '1.40',
          confidenceInterval: '1.27-1.55',
        },
      ],
    },
    citations: ['MED:123'],
  });
}

/** Asks for literature through the production service of Conversation. */
async function ask(
  route: (typeof reportRoutes)[number],
  slow: 'search' | 'consent',
) {
  const wait = async (here: typeof slow) => {
    if (slow === here) await staySilent('first', 'first');
  };
  const model = await createReportModel(route, (body, index) =>
    index
      ? answer(body)
      : {
          id: 'read-literature',
          name: literature,
          arguments: { topics: ['sleep'] },
        },
  );
  const fetcher = jest.fn(async () => {
    await wait('search');
    return {
      ok: true,
      status: 200,
      json: async () => ({ resultList: { result: [publication] } }),
    };
  });
  const send = createRagConversationService({
    selectedAi: async () =>
      selectedTextProvider(model.provider, model.remote, model.modelId),
    consent: { authorize: async () => 'authorized' },
    queryConsent: {
      authorize: async () => {
        await wait('consent');
        return 'authorized';
      },
    },
    externalEvidence: createEuropePmcMedicalEvidenceService({ fetcher }),
    loadLocalData: async () => localData([memoryRecord(1)]).data,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  const result = await throughSilence(
    send(
      '수면에 관한 의학 논문을 Europe PMC에서 찾아 설명해 줘.',
      [],
      new AbortController().signal,
    ),
  );
  return { result, model, fetcher };
}

test.each(
  pairRows(reportRoutes, ['search', 'consent'] as const).map(
    ([route, slow]) => ({ route, slow }),
  ),
)(
  '$route answers with literature after a $slow of ten minutes',
  async ({ route, slow }) => {
    const { result, model, fetcher } = await ask(route, slow);
    expect(result).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining('오즈비 1.40'),
      citations: [expect.objectContaining({ sourceKind: 'external_medical' })],
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(model.bodies).toHaveLength(2);
  },
);
