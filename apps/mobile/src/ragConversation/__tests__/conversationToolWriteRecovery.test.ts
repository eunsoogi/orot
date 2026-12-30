import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { createConversationTurnRetention } from '../conversationTurnRetention';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import { t } from '../../i18n';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

const event: ConversationToolEvent = {
  version: 1,
  operationRunId: 'synthetic-run',
  callId: 'tool-1',
  toolName: 'public-web-search',
  order: 1,
  status: 'started',
  inputSummary: { sourceKind: 'external_medical' },
  sources: [],
};

// Real session handlers and SQLite; inject only storage/binding failures, never provider requests.
test.each([
  'recovered',
  'recovered_failed',
  'recovered_cancelled',
  'recovered_interrupted',
  'binding_failed',
  'different_call',
  'different_run',
  'terminal_failed',
  'primary_stale',
  'primary_unavailable',
] as const)(
  'reports only unresolved retention failures: %s',
  async scenario => {
    const f = await healthContextFixture();
    let next = 0;
    const storage = createConversationArtifactStorage(f.database);
    let writes = 0;
    const adapter = {
      ...storage,
      appendToolEvent: async (
        input: Parameters<typeof storage.appendToolEvent>[0],
      ) => {
        writes += 1;
        if (
          writes === 1 ||
          scenario === 'terminal_failed' ||
          scenario === 'primary_stale' ||
          scenario === 'primary_unavailable' ||
          ((scenario === 'different_call' || scenario === 'different_run') &&
            input.event.callId === event.callId &&
            input.event.operationRunId === event.operationRunId)
        )
          throw new Error('Synthetic transient write failure');
        return storage.appendToolEvent(input);
      },
    };
    const sessions = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => adapter,
        onToolEventStored: async saved => {
          if (scenario === 'binding_failed' && saved.status !== 'started')
            throw new Error('Synthetic binding failure');
        },
        createId: () => `id-${++next}`,
        now: () => '2026-11-06T00:00:00.000Z',
      }),
    });
    const status =
      scenario === 'recovered_failed'
        ? 'failed'
        : scenario === 'recovered_cancelled'
          ? 'cancelled'
          : scenario === 'recovered_interrupted'
            ? 'interrupted'
            : 'completed';
    try {
      sessions.setDraft(1, 'Synthetic request');
      await sessions.send(1, async (_q, _h, _s, observer) => {
        observer!.onToolEvent!(event);
        observer!.onToolEvent!({
          ...event,
          status,
          ...(scenario === 'different_call' ? { callId: 'tool-2' } : {}),
          ...(scenario === 'different_run'
            ? { operationRunId: 'other-run' }
            : {}),
          resultSummary: { referenceCount: 0 },
        });
        return scenario === 'primary_stale' ||
          scenario === 'primary_unavailable'
          ? {
              status: 'failure',
              kind:
                scenario === 'primary_stale' ? 'stale_evidence' : 'unavailable',
            }
          : { status: 'answer', answer: 'Synthetic answer', citations: [] };
      });
      const turns = await storage.readToolTurns('id-1');
      const session = sessions.getSnapshot().sessions[0]!;
      if (scenario.startsWith('recovered')) {
        expect(turns[0]?.toolEvents).toMatchObject([
          { callId: 'tool-1', status },
        ]);
        expect(session.error).not.toBe(
          t('ragConversation.conversation.toolActivitySaveFailed'),
        );
      } else if (scenario === 'primary_stale') {
        expect(session.error).toBe(t('ragConversation.failureStaleEvidence'));
        expect(session.errorKind).toBe('generation');
      } else {
        expect(session.error).toBe(
          t('ragConversation.conversation.toolActivitySaveFailed'),
        );
      }
      expect(
        session.messages.some(
          message => message.content === 'Synthetic answer',
        ),
      ).toBe(
        scenario !== 'primary_stale' && scenario !== 'primary_unavailable',
      );
    } finally {
      sessions.dispose();
      f.close();
    }
  },
);

test('a rejected terminal source only retires its own pending start and never binds or replays', async () => {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);

  const report = jest.fn();
  const bind = jest.fn();
  const owner = {
    sessionId: 'session',
    turnId: 'turn',
    createdAt: '2026-11-06T00:00:00.000Z',
    storage,
  };
  try {
    await storage.createSession(
      owner.sessionId,
      await storage.currentGeneration(),
    );
    const turn = createConversationTurnRetention(owner);
    await turn.recordToolEvent(event);
    const reject = (
      overrides: Partial<typeof owner> = {},
      sessionVersion = 0,
      incomingEvent = event,
    ) =>
      createConversationTurnRetention({
        ...owner,
        ...overrides,
        sessionVersion,
        onToolEventStored: bind,
        captureToolSources: async incoming => ({
          event: {
            ...incoming,
            sources: [
              {
                sourceKind: 'personal_record',
                sourceId: 'x'.repeat(201),
                sourceRevision: '1',
                evidenceId: 'item',
                evidenceRevision: '2',
              },
            ],
          },
          dependencies: [],
        }),
      }).recordToolEvent({ ...incomingEvent, status: 'completed' });
    const status = async () =>
      (await storage.readToolTurns(owner.sessionId))[0]?.toolEvents[0]?.status;
    await expect(reject({ turnId: 'other' })).rejects.toThrow(
      'different message',
    );
    await expect(reject({}, 1)).rejects.toThrow('unavailable');
    await expect(
      reject({ createdAt: '2026-11-06T00:00:01.000Z' }),
    ).rejects.toThrow('Invalid conversation tool identity');
    expect(await status()).toBe('started');
    await turn.recordToolEvent({ ...event, status: 'cancelled' });
    await expect(reject()).rejects.toThrow(
      'Invalid conversation tool identity',
    );
    expect(await status()).toBe('cancelled');
    const next = { ...event, callId: 'another' };
    await turn.recordToolEvent(next);
    setDiagnostics({ enabled: true, report });
    await expect(reject({}, 0, next)).rejects.toThrow(
      'Invalid conversation tool identity',
    );
    expect(
      report.mock.calls
        .filter(([, stage]) => stage.startsWith('tool_event_'))
        .map(([, stage, outcome]) => [stage, outcome]),
    ).toEqual([
      ['tool_event_capture', 'started'],
      ['tool_event_capture', 'completed'],
      ['tool_event_write', 'started'],
      ['tool_event_write_source_id', 'failed'],
      ['tool_event_write', 'failed'],
      ['tool_event_discard', 'started'],
      ['tool_event_discard', 'completed'],
    ]);
    await expect(turn.recordToolEvent(next)).rejects.toThrow('unavailable');
    expect(bind).not.toHaveBeenCalled();
    expect(
      (await storage.readToolTurns(owner.sessionId))[0]?.toolEvents,
    ).toEqual([{ ...event, status: 'cancelled' }]);
  } finally {
    setDiagnostics.restore();
    f.close();
  }
});
