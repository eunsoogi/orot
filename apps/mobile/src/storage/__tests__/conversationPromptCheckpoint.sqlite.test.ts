import {
  mkdtempSync,
  rmSync,
  join,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES,
  promptPrefixWitness,
} from '../conversationPromptSession';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

const signal = new AbortController().signal;
const route = 'synthetic-route:model-a:account-a';
const createdAt = '2026-12-15T00:00:00.000Z';

async function sessionFixture(databasePath?: string) {
  const fixture = await healthContextFixture(undefined, databasePath);
  const storage = createConversationArtifactStorage(fixture.database);
  const session = { id: 'synthetic-session', version: 0 };
  const generation = await storage.currentGeneration();
  await storage.createSession(session.id, generation);
  await storage.createSession('synthetic-other', generation);
  const append = async (
    id: string,
    minute: number,
    options: { status?: 'complete' | 'partial'; sessionId?: string } = {},
  ) => {
    const row = {
      id,
      sessionId: options.sessionId ?? session.id,
      createdAt: `2026-12-01T00:${String(minute).padStart(2, '0')}:00.000Z`,
      question: `Synthetic question ${id}`,
    };
    const status = options.status ?? 'complete';
    if (status === 'complete')
      await storage.startRequest({ ...row, sessionVersion: 0 });
    await storage.append({
      ...row,
      providerId: apple.provider.id,
      modelId: apple.modelId,
      status,
      answer: `Synthetic answer ${id}`,
      sources: [],
    });
  };
  return { fixture, storage, session, append };
}

async function publishPrefix(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  session: { id: string; version: number },
  count: number,
  routeKey = route,
) {
  const turns = await storage.readEligiblePromptSession(
    session.id,
    session.version,
    signal,
  );
  return storage.publishPromptCheckpoint(
    {
      sessionId: session.id,
      version: session.version,
      routeKey,
      prefix: promptPrefixWitness(turns!, count),
      payloadKind: 'local_summary',
      payload: 'Synthetic summary of the covered prefix.',
      createdAt,
    },
    signal,
  );
}

test('reads the whole eligible session in order beyond the four-turn window', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 12; n++) await append(`turn-${n}`, n);
    await append('partial', 13, { status: 'partial' });
    await append('foreign', 14, { sessionId: 'synthetic-other' });
    const turns = await storage.readEligiblePromptSession(
      session.id,
      session.version,
      signal,
    );
    expect(turns?.map(turn => turn.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `turn-${i + 1}`),
    );
    expect(turns?.[0]).toMatchObject({
      question: 'Synthetic question turn-1',
      answer: 'Synthetic answer turn-1',
    });
    expect(
      await storage.readEligiblePromptSession(session.id, 1, signal),
    ).toBeNull();
    const aborted = new AbortController();
    aborted.abort();
    expect(
      await storage.readEligiblePromptSession(
        session.id,
        session.version,
        aborted.signal,
      ),
    ).toBeNull();
  } finally {
    fixture.close();
  }
});

test('publishes an exact prefix and returns the verbatim tail after reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orot-prompt-checkpoint-'));
  const path = join(dir, 'synthetic.db');
  try {
    const first = await sessionFixture(path);
    try {
      for (let n = 1; n <= 8; n++) await first.append(`turn-${n}`, n);
      expect(await publishPrefix(first.storage, first.session, 6)).toBe(
        'published',
      );
      // A suffix-only append keeps the covered prefix.
      await first.append('turn-9', 9);
    } finally {
      first.fixture.close();
    }
    const reopened = await healthContextFixture(undefined, path);
    try {
      const storage = createConversationArtifactStorage(reopened.database);
      const read = await storage.readPromptCheckpoint(
        'synthetic-session',
        0,
        route,
        signal,
      );
      expect(read).toMatchObject({
        status: 'current',
        payloadKind: 'local_summary',
        payload: 'Synthetic summary of the covered prefix.',
        prefix: { count: 6 },
      });
      if (read.status !== 'current') throw new Error('unreachable');
      expect(read.prefix.entries.map(entry => entry.id)).toEqual(
        Array.from({ length: 6 }, (_, i) => `turn-${i + 1}`),
      );
      expect(read.tail.map(turn => turn.id)).toEqual([
        'turn-7',
        'turn-8',
        'turn-9',
      ]);
      expect(read.tail[2]?.answer).toBe('Synthetic answer turn-9');
      expect(JSON.stringify(read.prefix)).not.toContain('Synthetic question');
      // Another route never reuses this route's checkpoint.
      expect(
        await storage.readPromptCheckpoint(
          'synthetic-session',
          0,
          'synthetic-route:model-b:account-a',
          signal,
        ),
      ).toMatchObject({ status: 'absent' });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects publication when the prefix or owner changed after the read', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 2; n <= 6; n++) await append(`turn-${n}`, n);
    const turns = await storage.readEligiblePromptSession(
      session.id,
      session.version,
      signal,
    );
    const input = {
      sessionId: session.id,
      version: session.version,
      routeKey: route,
      prefix: promptPrefixWitness(turns!, 4),
      payloadKind: 'local_summary' as const,
      payload: 'Synthetic summary.',
      createdAt,
    };
    // A backdated insert inside the prefix changes its exact order.
    await append('backdated', 1);
    expect(await storage.publishPromptCheckpoint(input, signal)).toBe(
      'prefix_changed',
    );
    expect(
      await storage.publishPromptCheckpoint({ ...input, version: 1 }, signal),
    ).toBe('owner_changed');
    expect(
      await storage.publishPromptCheckpoint(
        {
          ...input,
          payload: 'x'.repeat(MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES + 1),
        },
        signal,
      ),
    ).toBe('invalid');
    expect(
      await storage.publishPromptCheckpoint({ ...input, routeKey: '' }, signal),
    ).toBe('invalid');
    const aborted = new AbortController();
    aborted.abort();
    expect(await storage.publishPromptCheckpoint(input, aborted.signal)).toBe(
      'cancelled',
    );
    expect(
      await storage.readPromptCheckpoint(session.id, 0, route, signal),
    ).toMatchObject({ status: 'absent' });
  } finally {
    fixture.close();
  }
});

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
    const { rows } = await fixture.database.execute(
      'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
    );
    expect(rows[0]?.n).toBe(0);
  } finally {
    fixture.close();
  }
});

type Db = Awaited<ReturnType<typeof healthContextFixture>>['database'];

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
    const { rows } = await fixture.database.execute(
      'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
    );
    expect(rows[0]?.n).toBe(0);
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

test('removes a checkpoint when a backdated turn lands inside its prefix', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 2; n <= 5; n++) await append(`turn-${n}`, n);
    expect(await publishPrefix(storage, session, 3)).toBe('published');
    await append('backdated', 1);
    const { rows } = await fixture.database.execute(
      'SELECT COUNT(*) AS n FROM conversation_prompt_checkpoints',
    );
    expect(rows[0]?.n).toBe(0);
  } finally {
    fixture.close();
  }
});
