// First: it replaces native modules before anything loads them.
import {
  healthLookupApp,
  lookupQuestion,
} from '../testSupport/healthLookupApp';
import { definitions } from '../../../healthkit/testSupport/closedAnswerSyncFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { captureConversationToolSources } from '../captureConversationToolSources';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { lookupRecords } from '../testSupport/healthLookupRecords';

type Definitions = Parameters<typeof definitions>[0];
const signal = new AbortController().signal;

// An added record leaves the saved call stored. Reading the other calls of the
// conversation must not fail because of it.
test.each([
  { topic: 'measurements' },
  { topic: 'medications', medicationName: '합성약' },
] as const)(
  'an outdated lookup leaves a later one readable: %j',
  async lookup => {
    const f = await healthLookupApp('claude', lookup);
    try {
      await lookupRecords[lookup.topic].found(f);
      await lookupRecords.sleep.found(f);
      const ended = await f.launch();
      await ended.ask(lookupQuestion);
      f.model.lookUpAgain({ topic: 'sleep' });
      await f.askAndStop(ended);
      ended.store.dispose();
      await f.restart();
      await lookupRecords[lookup.topic].added(f);
      expect(await f.count('conversation_tool_periods')).toBe(2);

      const { rows } = await f.db.execute(
        "SELECT id, session_id, session_version FROM conversation_requests WHERE status = 'interrupted'",
      );
      const identity = {
        requestId: String(rows[0]!.id),
        sessionId: String(rows[0]!.session_id),
        sessionVersion: Number(rows[0]!.session_version),
      };
      const storage = createConversationArtifactStorage(f.db);
      const turns = await storage.readToolTurns(identity.sessionId);
      expect(turns.map(turn => turn.messageId)).toEqual([identity.requestId]);
      const app = await f.launch();
      const saved = await app.options.coldResume!.inspect(identity, signal);
      expect(saved?.events).toHaveLength(1);
      app.store.dispose();
    } finally {
      f.close();
    }
  },
  30_000,
);

test('a lookup of one medication that found nothing ends Continue once it is taken', async () => {
  const f = await healthLookupApp('claude', {
    topic: 'medications',
    medicationName: '합성약',
  });
  try {
    await definitions(f as unknown as Definitions);
    const ended = await f.launch();
    await f.askAndStop(ended);
    ended.store.dispose();
    await f.restart();
    const unchanged = await f.launch();
    expect(await f.ready(unchanged)).toBe(true);
    unchanged.store.dispose();

    await lookupRecords.medications.added(f);
    const app = await f.launch();
    expect(await f.ready(app)).toBe(false);
    app.store.dispose();
  } finally {
    f.close();
  }
}, 30_000);

test('an outdated lookup leaves the other call of its turn readable', async () => {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    await storage.createSession('session', await storage.currentGeneration());
    const turn = {
      sessionId: 'session',
      messageId: 'turn',
      createdAt: '2026-11-06T00:00:00.000Z',
      sessionVersion: 0,
    };
    const event = {
      version: 1 as const,
      operationRunId: 'run',
      callId: 'outdated',
      toolName: 'health',
      order: 1,
      status: 'completed' as const,
      inputSummary: { sourceKind: 'personal_record' as const },
      sources: [f.item],
    };
    await storage.appendToolEvent({
      ...turn,
      ...(await captureConversationToolSources(event, f.registry)),
    });
    await storage.appendToolEvent({
      ...turn,
      event: { ...event, callId: 'other', order: 2, sources: [] },
    });
    await f.repository.put('health_observation', { ...f.inside, id: 'added' });

    const { items, unavailable } =
      await storage.readToolTurnsSnapshot('session');
    expect(unavailable).toEqual([]);
    for (const turns of [items, await storage.readToolTurns('session')])
      expect(turns.flatMap(item => item.toolEvents)).toMatchObject([
        { callId: 'other' },
      ]);
  } finally {
    f.close();
  }
});
