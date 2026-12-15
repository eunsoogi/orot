import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import {
  createConversationPromptCheckpoints,
  promptPrefixWitness,
} from '../conversationPromptSession';
import {
  checkpointCount,
  publishPrefix,
  route,
  sessionFixture,
  signal,
} from '../testSupport/promptCheckpointSessions';

type Db = Awaited<ReturnType<typeof healthContextFixture>>['database'];

test.each([
  [
    'turn deletion',
    (db: Db) =>
      db.execute('DELETE FROM conversation_artifacts WHERE id=?', ['turn-2']),
  ],
  [
    'cited source withdrawal',
    (db: Db) =>
      db.execute(
        "INSERT INTO conversation_artifact_withdrawn_sources VALUES ('turn-2', 'manual_history', 'synthetic-record')",
      ),
  ],
  [
    'deletion marker',
    (db: Db) =>
      db.execute(
        "INSERT INTO conversation_deleted_artifacts VALUES ('turn-2')",
      ),
  ],
  [
    'invalid parent',
    (db: Db) =>
      db.execute("INSERT INTO conversation_invalid_parents VALUES ('turn-2')"),
  ],
  [
    'content change',
    (db: Db) =>
      db.execute(
        "UPDATE conversation_artifacts SET result_json=json_set(result_json, '$.answer', 'Changed synthetic answer') WHERE id='turn-2'",
      ),
  ],
  [
    'request eligibility change',
    (db: Db) =>
      db.execute(
        "UPDATE conversation_requests SET input_json='{}' WHERE id='turn-2'",
      ),
  ],
  [
    'session version change',
    (db: Db) =>
      db.execute(
        "UPDATE conversation_artifact_sessions SET version=version+1 WHERE id='synthetic-session'",
      ),
  ],
  [
    'session deletion',
    (db: Db) =>
      db.execute(
        "DELETE FROM conversation_artifact_sessions WHERE id='synthetic-session'",
      ),
  ],
  [
    'generation change',
    (db: Db) =>
      db.execute(
        'UPDATE conversation_artifact_generation SET generation=generation+1',
      ),
  ],
])('removes a covering checkpoint on %s', async (_name, mutate) => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 5; n++) await append(`turn-${n}`, n);
    expect(await publishPrefix(storage, session, 3)).toBe('published');
    await mutate(fixture.database);
    expect(await checkpointCount(fixture.database)).toBe(0);
  } finally {
    fixture.close();
  }
});

test('keeps a checkpoint when only an uncovered tail turn changes', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 5; n++) await append(`turn-${n}`, n);
    expect(await publishPrefix(storage, session, 3)).toBe('published');
    await fixture.database.execute(
      "DELETE FROM conversation_artifacts WHERE id='turn-5'",
    );
    const read = await storage.readPromptCheckpoint(
      session.id,
      session.version,
      route,
      signal,
    );
    expect(read).toMatchObject({ status: 'current', prefix: { count: 3 } });
    if (read.status === 'current')
      expect(read.tail.map(turn => turn.id)).toEqual(['turn-4']);
  } finally {
    fixture.close();
  }
});

test('removes a stale row on read and keeps original turns on discard', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 4; n++) await append(`turn-${n}`, n);
    expect(await publishPrefix(storage, session, 2)).toBe('published');
    // Simulate a mismatch that bypassed triggers (for example an older build).
    await fixture.database.execute(
      "UPDATE conversation_prompt_checkpoints SET covered_json=json_set(covered_json, '$[0].digest', 'other')",
    );
    expect(
      await storage.readPromptCheckpoint(session.id, 0, route, signal),
    ).toMatchObject({ status: 'stale' });
    expect(
      await storage.readPromptCheckpoint(session.id, 0, route, signal),
    ).toMatchObject({ status: 'absent' });

    expect(await publishPrefix(storage, session, 2)).toBe('published');
    expect(await publishPrefix(storage, session, 2, 'other-route')).toBe(
      'published',
    );
    await storage.discardPromptCheckpoints(session.id);
    expect(await checkpointCount(fixture.database)).toBe(0);
    const turns = await storage.readEligiblePromptSession(
      session.id,
      session.version,
      signal,
    );
    expect(turns).toHaveLength(4);
  } finally {
    fixture.close();
  }
});

test('does not reuse a checkpoint after an eligible backdated turn lands inside its prefix', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 2; n <= 5; n++) await append(`turn-${n}`, n);
    expect(await publishPrefix(storage, session, 3)).toBe('published');
    await append('backdated', 1);
    // The exact ordered prefix no longer matches, so the row is not reused.
    expect(
      await storage.readPromptCheckpoint(session.id, 0, route, signal),
    ).toMatchObject({ status: 'stale' });
    expect(await checkpointCount(fixture.database)).toBe(0);
  } finally {
    fixture.close();
  }
});

test('returns nothing and writes nothing after the archive owner retires', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 3; n++) await append(`turn-${n}`, n);
    const turns = await storage.readEligiblePromptSession(
      session.id,
      session.version,
      signal,
    );
    const retired = createConversationPromptCheckpoints(
      fixture.database,
      async () => {},
      () => false,
    );
    expect(
      await retired.publishPromptCheckpoint(
        {
          sessionId: session.id,
          version: session.version,
          routeKey: route,
          prefix: promptPrefixWitness(turns!, 2),
          payloadKind: 'local_summary',
          payload: 'Synthetic summary.',
          createdAt: '2026-12-15T00:00:00.000Z',
        },
        signal,
      ),
    ).toBe('owner_changed');
    expect(await checkpointCount(fixture.database)).toBe(0);
    expect(
      await retired.readEligiblePromptSession(session.id, 0, signal),
    ).toBeNull();
    expect(
      await retired.readPromptCheckpoint(session.id, 0, route, signal),
    ).toEqual({ status: 'owner_changed' });
  } finally {
    fixture.close();
  }
});
