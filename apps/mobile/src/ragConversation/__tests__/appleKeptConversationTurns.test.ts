import { installNativeModule } from '../../../test-support/installNativeModule';
import {
  appleTurnStage,
  createAppleTurnNativeModule,
} from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.mock('../../providers/apple/keptRequest', () => {
  const actual = jest.requireActual('../../providers/apple/keptRequest');
  const { trackKeptRequest } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return { ...actual, keptAnswer: trackKeptRequest(actual.keptAnswer) };
});
jest.mock('../../providers/apple/keptAside', () => {
  const actual = jest.requireActual('../../providers/apple/keptAside');
  const { trackKeptRequest } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return { ...actual, keptAside: trackKeptRequest(actual.keptAside) };
});
jest.mock('../conversationWorkflowOutcome', () => {
  const actual = jest.requireActual('../conversationWorkflowOutcome');
  const { trackAcceptedAnswers } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnAcceptedAnswer',
  );
  return trackAcceptedAnswers(actual);
});

jest.setTimeout(120_000);

test('the app keeps one session over a conversation and every small request of a turn', async () => {
  const { transport, payloads } = scriptedTransport(true);
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    // The shipping bridge reads the native module when it loads, so load it now.
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { appleFoundationModelsProvider } =
      require('../../providers/apple') as typeof import('../../providers/apple');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await appleFoundationModelsProvider.getAvailability();
    await withSyntheticHealthDatabase(30, async database => {
      const services = await appleTurnServices(database);
      const live = APPLE_TURN_SCENARIOS.filter(s => s.liveTurn);
      const sessions = new Set<string>();
      const count = jest.spyOn(transport, 'countTokens');
      for (const scenario of live) {
        payloads.length = 0;
        count.mockClear();
        // The measurement names the kind of answer that the app itself accepted.
        expect(await runAppleTurn(services, scenario, 1)).toMatchObject({
          status: 'answer',
          validatedAnswerKind: 'conversation',
        });
        // The template choice with the first reply, and its review, stay on every turn.
        expect(native.take().map(({ stage }) => stage)).toEqual([
          'template_choice',
          'first_reply_review',
          'answer',
        ]);
        const answer = payloads.find(wire => wire.kept)!;
        sessions.add(answer.kept!.session);
        expect(answer.kept!.history).toHaveLength(scenario.liveTurn! - 1);
        expect(answer.prompt).toContain(scenario.question);
        // None of these messages holds a sentence the app could remember, so the
        // answer cannot spend time on that field.
        expect(JSON.stringify(answer.nativeResponseSchema)).not.toContain(
          'authoredMemorySpan',
        );
        if (scenario.liveTurn! > 1)
          expect(payloads.filter(wire => wire.keptAside)).toHaveLength(2);
        // A model count would make the open conversation read everything again. With
        // five earlier turns it can summarize one, so only then is it worth that.
        if (scenario.liveTurn! > 1 && scenario.liveTurn! < 6)
          expect(count).not.toHaveBeenCalled();
      }
      expect(sessions.size).toBe(1);
    });
    expect(native.rejected()).toEqual([]);
  } finally {
    restore();
  }
});

test('names a lookup that a kept session chooses for a stopped answer', () => {
  const wire = {
    keptAside: 'session-1',
    nativeTools: [],
    schema: { kind: 'union', name: 'Lookup', choices: [] },
  } as unknown as Parameters<typeof appleTurnStage>[0];
  expect(appleTurnStage(wire, 'generate')).toBe('required_lookup');
});
