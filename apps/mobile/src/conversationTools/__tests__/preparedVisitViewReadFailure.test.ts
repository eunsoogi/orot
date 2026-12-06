// Synthetic data only: the prepared At a Glance visit card read fails while a
// typed composer request asks about the card. No real model or device runs.
import { providerSuccess } from '@orot/model-runtime';
import { createConversationToolBundle } from '../conversationToolBundle';
import { readPreparedVisitToolSource } from '../preparedVisitToolSource';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { localData } from '../../aiFeatures/integration/featureServiceFixtures';
import { runRagConversationTurn } from '../../ragConversation/service';
import {
  fixture,
  response,
} from '../../ragConversation/testSupport/conversationEnvelopeFixtures';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { t } from '../../i18n';

jest.mock('../preparedVisitToolSource', () => ({
  readPreparedVisitToolSource: jest.fn(),
}));

const operationRunId = 'synthetic-direct-visit-request';
const question =
  '합성 피부과에서 받은 치료 내역을 정리하고 진료 질문을 다시 만들어 줘';

function preparedVisitTool(
  signal: AbortSignal,
  data = { ...localData([]).data, conversationArtifactDiscovery: jest.fn() },
) {
  const registry = new LocalEvidenceReferenceRegistry();
  return createConversationToolBundle({
    data,
    registry,
    publicSearchSucceeded: false,
    observer: {
      inputOrigin: 'composer',
      preparedVisitReceipt: { select: jest.fn(), openProtection: jest.fn() },
    },
    researchInputs: createResearchInputTracker(registry),
    preparationOwner: { operationRunId, signal },
  }).tools.find(tool => tool.id === 'local-conversation-artifacts')!;
}

const viewRequest = (signal: AbortSignal) => ({
  input: { query: '진료 질문', view: 'prepared_visit_questions' },
  signal,
  operationRunId,
  operationKey: 'prepared-visit',
  allowedScope: { sourceKinds: ['generated_artifact' as const] },
  resultLimit: 1,
  maxPayloadBytes: 4096,
});

test.each([
  ['card read', 'read'],
  ['identifier scan', 'identifiers'],
] as const)(
  'a failed %s reports the prepared visit view as unavailable instead of failing the turn',
  async (_label, failure) => {
    const turn = new AbortController();
    const read = jest.mocked(readPreparedVisitToolSource).mockReset();
    if (failure === 'read')
      read.mockRejectedValue(new Error('Synthetic protected read failure'));
    else
      read.mockResolvedValue({
        prepared: {
          content: 'prepared_visit_questions: {"questions":["합성 질문?"]}',
          revalidate: jest.fn(async () => true),
        },
        current: () => true,
        detail: { metadata: { id: 'synthetic-turn', revision: 'r1' } },
        discovery: { read: jest.fn() },
      } as never);
    const data = {
      ...localData([]).data,
      conversationArtifactDiscovery: jest.fn(),
    };
    // The view scans the read card through the shared local data port.
    if (failure === 'identifiers')
      data.findIdentifiers = jest.fn(async () => {
        throw new Error('Synthetic identifier scan failure');
      });
    const tool = preparedVisitTool(turn.signal, data);
    const result = await tool.search(viewRequest(turn.signal));
    expect(read).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      items: [],
      coverage: [
        expect.objectContaining({
          sourceKind: 'generated_artifact',
          gaps: ['prepared_visit_questions_unavailable'],
          returnedCount: 0,
          unavailable: true,
        }),
      ],
      conflicts: [],
    });
  },
);

test.each([
  ['grounded', ['synthetic-evidence']],
  ['conversation', []],
] as const)(
  'a direct composer request still gives a %s answer and names the unread card',
  async (answerKind, citations) => {
    const turn = new AbortController();
    jest
      .mocked(readPreparedVisitToolSource)
      .mockReset()
      .mockRejectedValue(new Error('Synthetic protected read failure'));
    const f = fixture();
    f.generate
      .mockReset()
      .mockResolvedValueOnce(
        providerSuccess({
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'synthetic-prepared-visit-call',
              name: 'local-conversation-artifacts',
              arguments: {
                query: '진료 질문',
                view: 'prepared_visit_questions',
              },
            },
          ],
        }),
      )
      // The scripted reply never mentions the unread card: the app must.
      .mockResolvedValueOnce(
        response({
          type: 'result',
          value: { answerKind, answer: '기록에 남은 치료 내역을 정리했어요.' },
          citations,
        }),
      );
    const workflow = f.options.workflow as unknown as Record<
      string,
      unknown
    > & {
      execution: Record<string, unknown>;
      provider: Record<string, unknown>;
    };
    const outcome = await runRagConversationTurn(
      {
        ...f.options,
        question,
        workflow: {
          ...workflow,
          execution: {
            ...workflow.execution,
            operationRunId,
            allowedScope: {
              sourceKinds: ['external_medical', 'generated_artifact'],
            },
          },
          provider: {
            ...workflow.provider,
            capabilities: {
              inputTypes: ['text'],
              streaming: false,
              structuredOutput: false,
              toolCalling: true,
            },
          },
          tools: [preparedVisitTool(turn.signal)],
        } as never,
      },
      { signal: turn.signal },
    );
    expect(readPreparedVisitToolSource).toHaveBeenCalledTimes(1);
    // Before the fix the thrown card read became the generic workflow failure
    // shown as "답변을 만들지 못했어요. 잠시 후 다시 시도해 주세요."; an empty
    // card view then still blocked the grounded answer as insufficient.
    expect(outcome).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining(
        t('ragConversation.unreadSource.notice', {
          sources: t('ragConversation.unreadSource.preparedVisit'),
        }),
      ),
    });
    if (outcome.status !== 'answer') return;
    // The unread card is never cited; only the other current evidence is.
    expect(outcome.citations.map(item => item.evidenceId)).toEqual(citations);
    expect(
      outcome.citations.some(item => item.sourceKind === 'generated_artifact'),
    ).toBe(false);
    expect(JSON.stringify(outcome)).not.toContain(
      getRagConversationFailureCopy('unavailable'),
    );
    expect(f.generate).toHaveBeenCalledTimes(2);
  },
);
