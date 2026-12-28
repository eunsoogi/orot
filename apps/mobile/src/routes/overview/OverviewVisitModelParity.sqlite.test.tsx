import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import './testSupport/overviewVisitChangedEvidenceFixture';
import {
  makeProvider,
  selectedOption,
} from '../../agent/visitQuestions/testSupport/workflowFixtures';
import { clarificationQuestions } from '../../agent/visitQuestions/clarificationQuestions';
import { NO_SUPPORTED_OVERVIEW_VISIT_TOPIC } from '../../agent/visitQuestions/completeOverviewVisitContract';
import {
  createVisitConversationTool,
  visitConversationToolId,
} from '../../agent/visitQuestions/conversationEvidenceTool';
import { runVisitQuestionWorkflow } from '../../agent/visitQuestions/workflow';
import {
  canonicalVisitRequest,
  complete,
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
    [true, true],
    [false, true],
    [true, false],
  ] as const)(
    'matches prompt, steps, and result between on-device and 8K cloud with identical capabilities (admission=%s, guided=%s)',
    async (nativeContextAdmission, nativeVisitToolGuidance) => {
      const reply = complete(JSON.parse(uncitedCareOptions.text));
      const runFor = async (remote: boolean) => {
        let output: Awaited<ReturnType<typeof runVisitQuestionWorkflow>>;
        let sent: unknown[] = [];
        let prefetchCalls = 0;
        await withProtectedVisit(async fixture => {
          const spy = jest.spyOn(
            fixture.prepared.overviewHealthContextTool!,
            'search',
          );
          const transport = scriptedProvider(() => reply, {
            remote,
            nativeContextAdmission,
            nativeVisitToolGuidance,
          });
          output = await runVisitQuestionWorkflow({
            prepared: fixture.prepared,
            selection: transport.selection,
            providerOptions: transport.options,
            generatedTools: passiveTools(),
            request: canonicalVisitRequest,
            directOverview: true,
            ...(remote ? { recipient: 'synthetic-cloud-8k' } : {}),
            confirmConsent: async () => remote,
          });
          sent = transport.requests.map(
            ({ messages, responseFormat, tools }) => ({
              messages,
              responseFormat,
              tools,
            }),
          );
          prefetchCalls = spy.mock.calls.length;
        });
        return { output: output!, sent, prefetchCalls };
      };
      const local = await runFor(false);
      const cloud = await runFor(true);
      expect(local.prefetchCalls).toBe(1);
      expect(cloud.prefetchCalls).toBe(1);
      expect(cloud.sent).toEqual(local.sent);
      expect(local.output.status).toBe('ready');
      expect(cloud.output.status).toBe('ready');
      if (local.output.status === 'ready' && cloud.output.status === 'ready')
        expect(cloud.output.questions).toEqual(local.output.questions);
    },
  );

  test('handles NO_SUPPORTED_OVERVIEW_VISIT_TOPIC identically on on-device and 8K cloud', async () => {
    const noTopic = complete({
      type: 'result',
      value: {
        status: 'needs_clarification',
        message: NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
      },
      citations: [],
    });
    const runFor = async (remote: boolean) => {
      let output: Awaited<ReturnType<typeof runVisitQuestionWorkflow>>;
      await withProtectedVisit(async fixture => {
        const transport = scriptedProvider(() => noTopic, { remote });
        output = await runVisitQuestionWorkflow({
          prepared: fixture.prepared,
          selection: transport.selection,
          providerOptions: transport.options,
          generatedTools: passiveTools(),
          request: canonicalVisitRequest,
          directOverview: true,
          ...(remote ? { recipient: 'synthetic-cloud-8k' } : {}),
          confirmConsent: async () => remote,
        });
      });
      return output!;
    };
    const [local, cloud] = [await runFor(false), await runFor(true)];
    expect(local).toMatchObject({
      status: 'needs_clarification',
      message: NO_SUPPORTED_OVERVIEW_VISIT_TOPIC,
    });
    expect(cloud).toEqual(local);
  });
});
