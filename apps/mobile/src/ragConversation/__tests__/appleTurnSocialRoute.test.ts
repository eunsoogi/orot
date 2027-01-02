import { freshScopedConversationTask } from '../scopedConversationSelection';
import { restoreConversationTask } from '../conversationTaskVersions';
import type { RagConversationRunOptions } from '../service';
import { conversationToolDeclarations } from '../../conversationTools/conversationToolDeclarations';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { createAppleTurnNativeModule } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);

test('a current social prelude uses a direct first response and keeps only closed diagnostic intent tokens', async () => {
  const { transport } = scriptedTransport();
  const generate = transport.generate.bind(transport);
  transport.generate = async (request, id) => {
    const response = await generate(request, id);
    const [call] = response.toolCalls;
    return call?.name === 'propose_conversation_template'
      ? {
          ...response,
          toolCalls: [
            {
              ...call,
              arguments: { ...call.arguments, evidenceIntent: 'social' },
            },
          ],
        }
      : response;
  };
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async db => {
      expect(
        (
          await runAppleTurn(
            await appleTurnServices(db),
            APPLE_TURN_SCENARIOS[0]!,
            1,
          )
        ).status,
      ).toBe('answer');
      const calls = native.take();
      expect(calls.map(c => c.stage)).toEqual([
        'template_choice',
        'first_reply_review',
        'answer',
      ]);
      expect(calls[0]!.evidenceIntentTrace).toEqual({ proposed: 'social' });
      expect(calls[2]!.evidenceIntentTrace).toEqual({ applied: 'social' });
      const reads = Object.values(conversationToolDeclarations)
        .filter(({ kind }) => kind === 'read')
        .map(({ id }) => id);
      expect(
        calls[2]!.tools.filter(id =>
          reads.includes(id as (typeof reads)[number]),
        ),
      ).toEqual([]);
      expect(calls[2]!.tools).not.toContain(
        'save-ordinary-conversation-memory',
      );
      expect(calls[2]!.calledTools).toEqual([]);
      await transport.drain();
    });
  } finally {
    restore();
  }
});

test('only fresh authored ordinary social uses answer-first, and prior identities replay unchanged', () => {
  const options = {
    entryIntent: 'conversation',
    authoredCurrentRequest: true,
    ordinaryEvidenceIntent: 'social',
    workflow: {
      provider: { capabilities: {} },
      execution: { allowedScope: { sourceKinds: [] } },
      tools: [],
    },
  } as unknown as RagConversationRunOptions;
  const evidence = { items: [], coverage: [], conflicts: [] };
  const social = freshScopedConversationTask(options, evidence);
  expect(social.taskVersion).toMatch(
    /:evidence-social:answer-first:bound-actions$/u,
  );
  expect(restoreConversationTask(social)?.initialNativeToolMode).toBe(
    'answer-first',
  );
  expect(restoreConversationTask(social)?.initialBoundActionsOnly).toBe(true);
  const prior = restoreConversationTask({
    ...social,
    taskVersion: social.taskVersion.replace(/:bound-actions$/u, ''),
  })!;
  expect(prior.initialNativeToolMode).toBe('answer-first');
  expect(prior.initialBoundActionsOnly).toBeUndefined();
  const legacy = restoreConversationTask({
    ...social,
    taskVersion: social.taskVersion.replace(
      /:answer-first:bound-actions$/u,
      '',
    ),
  })!;
  expect(legacy.initialNativeToolMode).toBeUndefined();
  const compact = freshScopedConversationTask(
    { ...options, entryIntent: undefined },
    evidence,
  );
  expect(compact.taskVersion).toMatch(
    /:compact-presentation:answer-first:bound-actions$/u,
  );
  for (const override of [
    { authoredCurrentRequest: false },
    { ordinaryEvidenceIntent: 'record-aggregate' as const },
    { ordinaryEvidenceIntent: 'general-knowledge' as const },
    { ordinaryEvidenceIntent: 'uncertain' as const },
    { selectedSource: true as const },
    { suppressA2UIPresentation: true as const },
    { entryIntent: 'possibilities' as const },
  ])
    expect(
      freshScopedConversationTask({ ...options, ...override }, evidence)
        .initialNativeToolMode,
    ).not.toBe('answer-first');
});
