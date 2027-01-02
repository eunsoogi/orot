import { freshScopedConversationTask } from '../scopedConversationSelection';
import { restoreConversationTask } from '../conversationTaskVersions';
import type { RagConversationRunOptions } from '../service';
import { conversationToolDeclarations } from '../../conversationTools/conversationToolDeclarations';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { createAppleTurnNativeModule } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import { appleAnswerKindScenarios } from '../testSupport/appleConversationTurns/appleTurnAnswerPlan';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);

test('current social and general-knowledge preludes use direct first responses on the same native bridge', async () => {
  let evidenceIntent: 'social' | 'general-knowledge' = 'social';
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
              arguments: { ...call.arguments, evidenceIntent },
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
      const services = await appleTurnServices(db);
      for (const [index, kind] of (
        ['social', 'general-knowledge'] as const
      ).entries()) {
        evidenceIntent = kind;
        expect(
          (
            await runAppleTurn(
              services,
              kind === 'social'
                ? APPLE_TURN_SCENARIOS[0]!
                : appleAnswerKindScenarios[19]!,
              index + 1,
            )
          ).status,
        ).toBe('answer');
        const calls = native.take();
        expect(calls.map(c => c.stage)).toEqual([
          'template_choice',
          'first_reply_review',
          'answer',
        ]);
        expect(calls[0]!.evidenceIntentTrace).toEqual({
          proposed: evidenceIntent,
        });
        expect(calls[2]!.evidenceIntentTrace).toEqual({
          applied: evidenceIntent,
        });
        const reads = Object.values(conversationToolDeclarations)
          .filter(({ kind: toolKind }) => toolKind === 'read')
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
      }
    });
  } finally {
    restore();
  }
});

test('only fresh authored ordinary social or general knowledge uses answer-first, and prior identities replay unchanged', () => {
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
    { ordinaryEvidenceIntent: 'record-detail' as const },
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

test('fresh record intent opts into citation correction without changing old identities or social replies', () => {
  const options = {
    entryIntent: 'conversation',
    authoredCurrentRequest: true,
    ordinaryEvidenceIntent: 'record-aggregate',
    workflow: {
      provider: { capabilities: {} },
      execution: { allowedScope: { sourceKinds: [] } },
      tools: [],
    },
  } as unknown as RagConversationRunOptions;
  const evidence = { items: [], coverage: [], conflicts: [] };
  for (const kind of ['record-aggregate', 'record-detail'] as const) {
    const current = freshScopedConversationTask(
      { ...options, ordinaryEvidenceIntent: kind },
      evidence,
    );
    expect(current.taskVersion).toMatch(/:citation-correction$/u);
    expect(
      restoreConversationTask(current)?.correctsIndependentResultCitations,
    ).toBe(true);
    const old = restoreConversationTask({
      ...current,
      taskVersion: current.taskVersion.replace(/:citation-correction$/u, ''),
    })!;
    expect(old.correctsIndependentResultCitations).toBeUndefined();
    expect(
      old.correctionInstructionForInvalidResult?.(
        'An evidence-independent response must not claim source citations.',
      ),
    ).toBeUndefined();
    expect(
      current.correctionInstructionForInvalidResult?.(
        'An evidence-independent response must not claim source citations.',
      ),
    ).toContain('grounded');
  }
  const general = freshScopedConversationTask(
    { ...options, ordinaryEvidenceIntent: 'general-knowledge' },
    evidence,
  );
  expect(general.taskVersion).toMatch(
    /:evidence-general-knowledge:answer-first:bound-actions$/u,
  );
  expect(restoreConversationTask(general)?.initialBoundActionsOnly).toBe(true);
  expect(general.correctsIndependentResultCitations).toBeUndefined();
  const oldGeneral = restoreConversationTask({
    ...general,
    taskVersion: general.taskVersion.replace(
      /:answer-first:bound-actions$/u,
      '',
    ),
  })!;
  expect(oldGeneral.initialNativeToolMode).toBeUndefined();
  expect(
    restoreConversationTask({
      ...general,
      taskVersion: general.taskVersion.replace(/:bound-actions$/u, ''),
    }),
  ).toBeUndefined();
  expect(
    freshScopedConversationTask(
      { ...options, authoredCurrentRequest: false },
      evidence,
    ).correctsIndependentResultCitations,
  ).toBeUndefined();
});
