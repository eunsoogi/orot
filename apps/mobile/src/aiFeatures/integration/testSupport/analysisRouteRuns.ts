import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import {
  makeProvider,
  preparedContext,
  selectedOption,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { fixture } from '../../../ragConversation/testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input as possibilityInput,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { dailyTestConsent } from './dailyTestConsent';
import {
  growingRead,
  growingToolId,
  type SyntheticReads,
} from './growingEvidenceTool';
import { runDailyGraphFixture } from './runDailyGraphFixture';
import { selectedPatternServiceFixture } from './selectedPatternServiceFixture';

/** How one app analysis ended and what it cost. */
type Outcome = { status: string | undefined; reads: number; calls: number };

const complete = (value: unknown): LanguageModelResponse => ({
  text: JSON.stringify(value),
  toolCalls: [],
  finishReason: 'complete',
});

type QueryOrdinal = (read: number) => number;
/** Reads while a read is offered and wanted, then writes from the evidence.
 * The staged Disease route asks for the choice and the read separately. */
function reader(
  wanted: number,
  queryOrdinal: QueryOrdinal | undefined,
  final: () => LanguageModelResponse,
) {
  let reads = 0;
  let calls = 0;
  const reply = (request: LanguageModelRequest) => {
    calls++;
    const [first] = request.messages;
    if (
      first?.role === 'system' &&
      typeof first.content === 'string' &&
      first.content.startsWith('Pick one available read')
    )
      return complete(
        reads < wanted
          ? { tool: growingToolId }
          : { decision: 'ready_to_finalize' },
      );
    return reads < wanted && request.tools?.length
      ? growingRead(++reads, queryOrdinal?.(reads))
      : final();
  };
  return { reply, calls: () => calls };
}

async function daily(
  wanted: number,
  readsOf: SyntheticReads,
  queryOrdinal?: QueryOrdinal,
): Promise<Outcome> {
  let reads = () => 0;
  const model = reader(wanted, queryOrdinal, () =>
    complete({ type: 'result', value: { indexes: [0] } }),
  );
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false, toolCalling: true },
  });
  jest
    .spyOn(provider, 'generate')
    .mockImplementation(async request => providerSuccess(model.reply(request)));
  const selected = selectedTextProvider(provider, true);
  if (selected.status !== 'ready') throw new Error('fixture');
  const result = await runDailyGraphFixture({
    selected,
    consent: dailyTestConsent(async () => 'authorized'),
    facts: [{ text: 'Synthetic fact', role: 'evidence' }],
    signal: new AbortController().signal,
    tools: owner => {
      const evidence = readsOf({
        admit: item => owner.registerProjection(0, item.content),
      });
      reads = evidence.reads;
      return [evidence.tool];
    },
  });
  return {
    status: result?.status,
    reads: reads(),
    calls: model.calls(),
  };
}

async function visit(
  wanted: number,
  readsOf: SyntheticReads,
  queryOrdinal?: QueryOrdinal,
): Promise<Outcome> {
  const evidence = readsOf();
  const prepared = preparedContext();
  const searchEvidence = jest.fn(async () => ({
    batch: evidence.next(),
    metadataByCitation: new Map(),
    memoryStatus: 'available' as const,
  }));
  const { provider } = makeProvider([]);
  const model = reader(wanted, queryOrdinal, () =>
    complete({
      type: 'result',
      value: {
        status: 'suggestions',
        questions: [
          {
            kind: 'confirmed_fact',
            questionText: '이 기록과 관련해 어떤 점을 살펴보면 좋을까요?',
            rationale: '현재 기록에 확인할 내용이 있어요.',
            priority: 'routine',
            evidenceIds: ['evidence-1'],
          },
        ],
      },
      citations: ['evidence-1'],
    }),
  );
  provider.generate = async request => providerSuccess(model.reply(request));
  const { selection, option } = selectedOption(provider, 'on-device');
  const result = await runVisitQuestionWorkflow({
    prepared: { ...prepared, searchEvidence } as never,
    selection,
    providerOptions: [{ ...option, contextWindowTokens: 65_536 }],
  });
  return {
    status: result.status,
    reads: evidence.reads(),
    calls: model.calls(),
  };
}

async function disease(
  wanted: number,
  readsOf: SyntheticReads,
  queryOrdinal?: QueryOrdinal,
): Promise<Outcome> {
  const evidence = readsOf({
    sourceKind: 'external_medical',
  });
  const f = fixture();
  const model = reader(wanted, queryOrdinal, () =>
    complete({
      type: 'result',
      value: { answerKind: 'grounded', answer },
      citations: ['synthetic-evidence'],
    }),
  );
  f.generate
    .mockReset()
    .mockImplementation(async (request: LanguageModelRequest) =>
      providerSuccess(model.reply(request)),
    );
  const { workflow } = f.options;
  const result = await runRagConversationTurn({
    ...f.options,
    question: possibilityInput.request,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    workflow: {
      ...workflow,
      tools: [evidence.tool],
      provider: {
        ...workflow.provider,
        capabilities: { ...workflow.provider.capabilities, toolCalling: true },
      },
      execution: {
        ...workflow.execution,
        budget: analysisWorkflowBudget({}),
      },
    },
  } as never);
  return {
    status: result.status,
    reads: evidence.reads(),
    calls: model.calls(),
  };
}

async function pattern(
  wanted: number,
  readsOf: SyntheticReads,
  queryOrdinal?: QueryOrdinal,
): Promise<Outcome> {
  let reads = () => 0;
  const f = selectedPatternServiceFixture(false, {
    toolCalling: true,
    contextWindowTokens: 65_536,
    tools: async ({ registry }) => {
      const evidence = readsOf({
        admit: ({ content, ...reference }) =>
          registry.add({
            reference,
            content,
            validate: async () => true,
            readSource: async () => ({ status: 'changed' }),
          }),
      });
      reads = evidence.reads;
      return {
        offer: {} as never,
        tools: [evidence.tool],
        declaredResultTools: [],
      };
    },
  });
  const model = reader(wanted, queryOrdinal, () =>
    complete({ type: 'result', value: { presentation: 'difference-first' } }),
  );
  f.generate.mockImplementation(async request =>
    providerSuccess(model.reply(request)),
  );
  f.prepare();
  const result = await f.service.launch(f.question, {
    signal: f.signal,
    isCurrent: f.isCurrent,
  });
  return {
    status: result?.status,
    reads: reads(),
    calls: model.calls(),
  };
}

/** Every report a person starts, with the status its finished run has. */
export const analysisRoutes = [
  ['Daily Summary', daily, 'result'],
  ['Visit Questions', visit, 'ready'],
  ['Disease Possibility', disease, 'answer'],
  ['Health Pattern', pattern, 'ready'],
] as const;
