import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationTurnRetention } from '../conversationTurnRetention';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

const baseEvent: ConversationToolEvent = {
  version: 1,
  operationRunId: 'synthetic-run',
  callId: 'tool-1',
  toolName: 'local-personal-records',
  order: 1,
  status: 'started',
  inputSummary: { sourceKind: 'personal_record' },
  sources: [],
};
const createdAt = '2026-11-06T00:00:00.000Z';
const badId = 'raw-secret-' + 'x'.repeat(201);
const validSource = {
  sourceKind: 'personal_record' as const,
  sourceId: 'record-1',
  sourceRevision: '1',
  evidenceId: 'item-1',
  evidenceRevision: '2',
};

test('retires only matching started call across five source rejections and preserves siblings and non-source failures', async () => {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);

  const report = jest.fn();
  const bind = jest.fn();
  const owner = { sessionId: 'session', turnId: 'turn', createdAt, storage };
  const reject = (
    incoming: ConversationToolEvent,
    source: Record<string, unknown>,
    overrides: Partial<typeof owner> = {},
    eventPatch: Record<string, unknown> = {},
  ) =>
    createConversationTurnRetention({
      ...owner,
      ...overrides,
      onToolEventStored: bind,
      captureToolSources: async value => ({
        event: {
          ...value,
          ...eventPatch,
          sources: [source],
        } as unknown as ConversationToolEvent,
        dependencies: [],
      }),
    }).recordToolEvent(incoming);
  try {
    await storage.createSession(
      owner.sessionId,
      await storage.currentGeneration(),
    );
    const turn = createConversationTurnRetention(owner);
    await turn.recordToolEvent({ ...baseEvent, callId: 'sibling', order: 1 });
    await turn.recordToolEvent({
      ...baseEvent,
      callId: 'keep-start',
      order: 2,
    });
    const keepEvent = { ...baseEvent, callId: 'keep-start', order: 2 };
    setDiagnostics({ enabled: true, report });
    for (const run of [
      () =>
        reject(
          { ...keepEvent, status: 'completed' },
          validSource,
          {},
          { toolName: badId },
        ),
      () =>
        reject({ ...keepEvent, status: 'completed' }, validSource, {
          turnId: badId,
        }),
      () =>
        reject({ ...keepEvent, status: 'completed' }, validSource, {
          createdAt: '2026-11-06T00:00:00Z',
        }),
      () => reject(keepEvent, { ...validSource, sourceId: badId }),
    ]) {
      await expect(run()).rejects.toThrow(
        'Invalid conversation tool identity.',
      );
    }
    expect(
      report.mock.calls.some(([, stage]) => stage === 'tool_event_discard'),
    ).toBe(false);

    const sourceCases = [
      ['source_kind', { ...validSource, sourceKind: 'bad' }],
      ['source_revision', { ...validSource, sourceRevision: badId }],
      ['evidence_revision', { ...validSource, evidenceRevision: badId }],
      ['source_id', { ...validSource, sourceId: badId }],
      ['evidence_id', { ...validSource, evidenceId: badId }],
    ] as const;
    for (const [index, [phase, badSource]] of sourceCases.entries()) {
      const callId = `call-${phase}`;
      const order = index + 3;
      await turn.recordToolEvent({ ...baseEvent, callId, order });
      report.mockClear();
      await expect(
        reject({ ...baseEvent, callId, order, status: 'completed' }, badSource),
      ).rejects.toThrow('Invalid conversation tool identity.');
      expect(
        report.mock.calls
          .filter(([, stage]) => stage.startsWith('tool_event_'))
          .map(([, stage, outcome]) => [stage, outcome]),
      ).toEqual([
        ['tool_event_capture', 'started'],
        ['tool_event_capture', 'completed'],
        ['tool_event_write', 'started'],
        [`tool_event_write_${phase}`, 'failed'],
        ['tool_event_write', 'failed'],
        ['tool_event_discard', 'started'],
        ['tool_event_discard', 'completed'],
      ]);
      expect(JSON.stringify(report.mock.calls)).not.toContain('raw-secret');
      const reopened = createConversationArtifactStorage(f.database);
      const events =
        (await reopened.readToolTurns(owner.sessionId))[0]?.toolEvents ?? [];
      expect(events.map(item => [item.callId, item.status])).toEqual([
        ['sibling', 'started'],
        ['keep-start', 'started'],
      ]);
      await expect(
        turn.recordToolEvent({ ...baseEvent, callId, order }),
      ).rejects.toThrow('unavailable');
    }
    expect(bind).not.toHaveBeenCalled();
  } finally {
    setDiagnostics.restore();
    f.close();
  }
});

test('guards mismatched call metadata and terminal statuses against delayed source rejection', async () => {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);
  const owner = { sessionId: 'session', turnId: 'turn', createdAt, storage };
  const badSource = { ...validSource, sourceId: badId };
  try {
    await storage.createSession(
      owner.sessionId,
      await storage.currentGeneration(),
    );
    const turn = createConversationTurnRetention(owner);
    const guardEvent = { ...baseEvent, callId: 'guard-call', order: 1 };
    await turn.recordToolEvent(guardEvent);
    const tryRejected = (candidate: ConversationToolEvent) =>
      createConversationTurnRetention({
        ...owner,
        captureToolSources: async value => ({
          event: { ...value, sources: [badSource] },
          dependencies: [],
        }),
      }).recordToolEvent({ ...candidate, status: 'completed' });
    for (const mismatch of [
      { ...guardEvent, toolName: 'other-tool' },
      { ...guardEvent, order: 99 },
      {
        ...guardEvent,
        inputSummary: { sourceKind: 'reviewed_memory' as const },
      },
    ]) {
      await expect(tryRejected(mismatch)).rejects.toThrow(
        'Invalid conversation tool identity.',
      );
      await storage.discardToolEvent({
        sessionId: owner.sessionId,
        messageId: owner.turnId,
        sessionVersion: 0,
        operationRunId: mismatch.operationRunId,
        callId: mismatch.callId,
        started: { createdAt, event: mismatch },
      });
    }
    expect(
      (await storage.readToolTurns(owner.sessionId))[0]?.toolEvents.find(
        e => e.callId === 'guard-call',
      )?.status,
    ).toBe('started');
    for (const [index, status] of (
      ['completed', 'failed', 'cancelled', 'interrupted'] as const
    ).entries()) {
      const terminalBase = {
        ...baseEvent,
        callId: `term-${status}`,
        order: index + 2,
      };
      await turn.recordToolEvent(terminalBase);
      await turn.recordToolEvent({
        ...terminalBase,
        status,
        ...(status === 'completed'
          ? { resultSummary: { referenceCount: 0 } }
          : {}),
      });
      await expect(tryRejected(terminalBase)).rejects.toThrow(
        'Invalid conversation tool identity.',
      );
      await storage.discardToolEvent({
        sessionId: owner.sessionId,
        messageId: owner.turnId,
        sessionVersion: 0,
        operationRunId: terminalBase.operationRunId,
        callId: terminalBase.callId,
        started: { createdAt, event: terminalBase },
      });
      const current = (
        await storage.readToolTurns(owner.sessionId)
      )[0]?.toolEvents.find(e => e.callId === terminalBase.callId);
      expect(current?.status).toBe(status);
    }
  } finally {
    f.close();
  }
});
