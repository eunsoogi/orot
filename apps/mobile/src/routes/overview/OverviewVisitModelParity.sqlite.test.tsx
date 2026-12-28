import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import './testSupport/overviewVisitChangedEvidenceFixture';
import { createExecutionConsentRegistry } from '../../agent/execution/consentRegistry';
import { visitBaseConsentScope } from '../../agent/execution/inferenceConsentScopes';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { prepareDirectOverviewVisitEvidence } from '../../agent/visitQuestions/directOverviewVisitEvidence';
import { createVisitQuestionTaskResponder } from '../../agent/visitQuestions/taskContract';
import {
  makeProvider,
  selectedOption,
} from '../../agent/visitQuestions/testSupport/workflowFixtures';
import { clarificationQuestions } from '../../agent/visitQuestions/clarificationQuestions';
import {
  createVisitConversationTool,
  visitConversationToolId,
} from '../../agent/visitQuestions/conversationEvidenceTool';
import { runVisitQuestionWorkflow } from '../../agent/visitQuestions/workflow';
import {
  canonicalVisitRequest,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../../agent/visitQuestions/testSupport/overviewCanonicalVisitFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import type { VisitModelKind } from './testSupport/syntheticVisitReplies';
import { clarify, read } from './testSupport/visitReplyScripts';

jest.setTimeout(15_000);

const models: readonly VisitModelKind[] = [
  'on-device',
  'anthropic-api',
  'account',
];
const uncitedText = clarificationQuestions[0]!.questionText;
const unverified =
  '만든 질문을 기록과 맞춰 확인하지 못해 표시하지 않았어요. 다시 시도해 주세요.';
const recentEmpty =
  '최근 30일의 건강 기록에서 진료 질문에 쓸 근거를 찾지 못했어요.';

const uncitedCareOptions = {
  text: JSON.stringify({
    type: 'result',
    value: {
      status: 'suggestions',
      questions: [
        {
          kind: 'clarification',
          clarificationId: 'careOptions',
          priority: 'routine',
        },
      ],
    },
    citations: [],
  }),
};

describe('Overview Visit Questions model parity', () => {
  test.each(
    models.flatMap(model =>
      ([false, true] as const).map(savedQuestion => ({ model, savedQuestion })),
    ),
  )(
    'accepts valid uncited clarification suggestions identically across models (model=$model, saved=$savedQuestion)',
    async ({ model, savedQuestion }) => {
      const result = await pressCreateVisitQuestions({
        model,
        savedQuestion,
        replies: [read, uncitedCareOptions],
      });
      expect(result.outcome).toMatchObject({ status: 'answer' });
      expect(result.card).toContain(uncitedText);
      expect(result.card).not.toContain(unverified);
      expect(result.savedCount).toBe(savedQuestion ? 1 : 0);
    },
  );

  test.each(
    models.flatMap(model =>
      ([false, true] as const).map(savedQuestion => ({ model, savedQuestion })),
    ),
  )(
    'returns recent 30-day empty notice without model calls across models (model=$model, saved=$savedQuestion)',
    async ({ model, savedQuestion }) => {
      let prefetchSpy: jest.SpyInstance | undefined;
      const result = await pressCreateVisitQuestions({
        model,
        savedQuestion,
        replies: [read, clarify('최근 기록이 없어 확인할 주제가 부족해요.')],
        beforeCreate: async f => {
          await f.records.delete('health_observation', f.observation.id);
          prefetchSpy = jest.spyOn(
            f.prepared.overviewHealthContextTool!,
            'search',
          );
        },
      });
      expect(prefetchSpy).toHaveBeenCalledTimes(1);
      expect(result.wires).toHaveLength(0);
      expect(result.outcome).toEqual({
        status: 'no_evidence',
        visitEmptyScope: 'recent_local_health',
      });
      expect(result.card).toContain(recentEmpty);
      expect(result.savedCount).toBe(savedQuestion ? 1 : 0);
    },
  );

  test('direct Overview with meal permission exposes local-conversation-period on-device without hiding tools', async () => {
    await withProtectedVisit(async fixture => {
      const mealTool = createVisitConversationTool({
        photos: [],
        readMeals: async () => undefined,
        timeZone: 'UTC',
        now: () => now,
        metadata: new Map(),
        notice: () => {},
      });
      const offeredToolNames: (readonly string[])[] = [];
      const transport = scriptedProvider(wire => {
        offeredToolNames.push((wire.tools ?? []).map(tool => tool.name));
        return {
          text: '',
          toolCalls: [],
          finishReason: 'complete',
          structuredOutput: JSON.parse(uncitedCareOptions.text),
        };
      });
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: transport.selection,
        providerOptions: transport.options,
        generatedTools: [...passiveTools(), mealTool],
        includesMeals: true,
        request: canonicalVisitRequest,
        directOverview: true,
        confirmConsent: async () => false,
      });
      expect(result.status).toBe('ready');
      expect(offeredToolNames[0]).toContain(visitConversationToolId);
    });
  });

  test('remote declined consent stops after local prefetch without sending a model request', async () => {
    await withProtectedVisit(async fixture => {
      const { provider, requests } = makeProvider([]);
      const { selection, option } = selectedOption(provider);
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection,
        providerOptions: [option],
        recipient: 'synthetic-remote-recipient',
        confirmConsent,
        directOverview: true,
      });
      expect(result.status).toBe('consent_required');
      expect(confirmConsent).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(0);
    });
  });

  test.each([
    'missing_personal_record',
    'narrowed_source_ids',
    'narrowed_time_range',
    'missing_health_category',
  ] as const)(
    'skips direct Overview prefetch when scope or consent excludes general health records (%s)',
    async mode => {
      await withProtectedVisit(async fixture => {
        const search = jest.fn(
          fixture.prepared.overviewHealthContextTool!.search,
        );
        const { provider } = makeProvider([]);
        const scopes = {
          missing_personal_record: {
            sourceKinds: ['reviewed_memory'] as const,
          },
          narrowed_source_ids: {
            sourceKinds: ['personal_record'] as const,
            sourceIds: ['only-one'],
          },
          narrowed_time_range: {
            sourceKinds: ['personal_record'] as const,
            timeRange: {
              fromInclusive: '2026-10-01T00:00:00Z',
              toExclusive: '2026-10-02T00:00:00Z',
            },
          },
          missing_health_category: {
            sourceKinds: ['personal_record'] as const,
          },
        };
        const consentScope =
          mode === 'missing_health_category'
            ? {
                ...visitBaseConsentScope(false),
                dataCategories: ['appointments'] as const,
              }
            : visitBaseConsentScope(false);
        const result = await prepareDirectOverviewVisitEvidence(
          {
            execution: {
              operationRunId: 'synthetic-scope-check',
              providerId: provider.id,
              modelId: 'synthetic-model',
              recipient: 'synthetic-remote',
              remoteProcessing: true,
              consentScope,
              allowedScope: scopes[mode],
              budget: analysisWorkflowBudget({}),
            },
            provider,
            request: canonicalVisitRequest,
            task: createVisitQuestionTaskResponder(),
            initialEvidence: { items: [], coverage: [], conflicts: [] },
            tools: [{ ...fixture.prepared.overviewHealthContextTool!, search }],
            consent: createExecutionConsentRegistry(async () => false),
            revalidateEvidence: async () => true,
          },
          new AbortController().signal,
        );
        expect(result).toEqual({ status: 'unavailable' });
        expect(search).not.toHaveBeenCalled();
      });
    },
  );
});
