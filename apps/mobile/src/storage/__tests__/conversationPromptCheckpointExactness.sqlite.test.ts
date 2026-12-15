import type { SqlDatabase, SqlTransaction } from '@orot/storage';
import {
  createConversationPromptCheckpoints,
  promptPrefixWitness,
} from '../conversationPromptSession';
import {
  checkpointCount,
  publishPrefix,
  route,
  sessionFixture,
  withPromptSessionConnections,
  signal,
} from '../testSupport/promptCheckpointSessions';

/** Runs `afterInsert` after the checkpoint or route INSERT and before commit. */
function interruptAfterInsert(database: SqlDatabase, afterInsert: () => void) {
  const wrap = (tx: SqlTransaction): SqlTransaction => ({
    ...tx,
    commit: () => tx.commit(),
    rollback: () => tx.rollback(),
    async execute(query, parameters) {
      const result = await tx.execute(query, parameters);
      if (query.includes('INTO conversation_prompt_')) afterInsert();
      return result;
    },
  });
  return {
    ...database,
    execute: database.execute.bind(database),
    transaction: operation => database.transaction(tx => operation(wrap(tx))),
  } as SqlDatabase;
}

/** Runs `afterCallback` once the publish callback returned. The callback
 * commits synchronously right after its last check, so this is after commit. */
function interruptAfterCallback(
  database: SqlDatabase,
  afterCallback: () => void,
) {
  return {
    ...database,
    execute: database.execute.bind(database),
    transaction: operation =>
      database.transaction(async tx => {
        await operation(tx);
        afterCallback();
      }),
  } as SqlDatabase;
}

async function storedPayload(database: SqlDatabase) {
  const { rows } = await database.execute(
    'SELECT payload FROM conversation_prompt_checkpoints',
  );
  return rows.map(row => row.payload);
}

test.each(['owner retirement', 'cancellation'] as const)(
  'keeps the earlier checkpoint when %s happens after insert',
  async interruption => {
    const { fixture, storage, session, append } = await sessionFixture();
    try {
      for (let n = 1; n <= 6; n++) await append(`turn-${n}`, n);
      expect(await publishPrefix(storage, session, 2)).toBe('published');
      const turns = await storage.readEligiblePromptSession(
        session.id,
        session.version,
        signal,
      );
      let current = true;
      const controller = new AbortController();
      const interrupt = () =>
        interruption === 'owner retirement'
          ? (current = false)
          : controller.abort();
      const store = createConversationPromptCheckpoints(
        interruptAfterInsert(fixture.database, interrupt),
        async () => {},
        () => current,
      );
      const result = await store.publishPromptCheckpoint(
        {
          sessionId: session.id,
          version: session.version,
          routeKey: route,
          prefix: promptPrefixWitness(turns!, 4),
          payloadKind: 'local_summary',
          payload: 'Replacement synthetic summary.',
          createdAt: '2026-12-15T00:00:00.000Z',
        },
        controller.signal,
      );
      expect(result).toBe(
        interruption === 'owner retirement' ? 'owner_changed' : 'cancelled',
      );
      // The earlier committed checkpoint is preserved unchanged.
      expect(await storedPayload(fixture.database)).toEqual([
        'Synthetic summary of the covered prefix.',
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each(['owner retirement', 'cancellation'] as const)(
  'keeps a committed replacement when %s only happens after commit',
  async interruption => {
    const { fixture, storage, session, append } = await sessionFixture();
    try {
      for (let n = 1; n <= 6; n++) await append(`turn-${n}`, n);
      expect(await publishPrefix(storage, session, 2)).toBe('published');
      const turns = await storage.readEligiblePromptSession(
        session.id,
        session.version,
        signal,
      );
      let current = true;
      const controller = new AbortController();
      const store = createConversationPromptCheckpoints(
        interruptAfterCallback(fixture.database, () =>
          interruption === 'owner retirement'
            ? (current = false)
            : controller.abort(),
        ),
        async () => {},
        () => current,
      );
      const result = await store.publishPromptCheckpoint(
        {
          sessionId: session.id,
          version: session.version,
          routeKey: route,
          prefix: promptPrefixWitness(turns!, 4),
          payloadKind: 'local_summary',
          payload: 'Replacement synthetic summary.',
          createdAt: '2026-12-15T00:00:00.000Z',
        },
        controller.signal,
      );
      // The check and commit were one step, so the result matches what other
      // connections can already read.
      expect(result).toBe('published');
      expect(await storedPayload(fixture.database)).toEqual([
        'Replacement synthetic summary.',
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('keeps a checkpoint when an ineligible partial turn is inserted inside its prefix', async () => {
  const { fixture, storage, session, append } = await sessionFixture();
  try {
    for (let n = 1; n <= 32; n++) await append(`turn-${n}`, n);
    expect(await publishPrefix(storage, session, 28)).toBe('published');
    await append('older-partial', 0, { status: 'partial' });
    const read = await storage.readPromptCheckpoint(
      session.id,
      session.version,
      route,
      signal,
    );
    expect(read).toMatchObject({ status: 'current', prefix: { count: 28 } });
    if (read.status === 'current') expect(read.tail).toHaveLength(4);
  } finally {
    fixture.close();
  }
});

test.each([
  [
    'request status',
    "UPDATE conversation_requests SET status=status WHERE id='turn-2'",
  ],
  [
    'turn content',
    "UPDATE conversation_artifacts SET result_json=result_json WHERE id='turn-2'",
  ],
  [
    'session row',
    "UPDATE conversation_artifact_sessions SET version=version WHERE id='synthetic-session'",
  ],
  [
    'generation',
    'UPDATE conversation_artifact_generation SET generation=generation',
  ],
])(
  'keeps a checkpoint when a covered %s is rewritten with the same value',
  async (_name, sql) => {
    const { fixture, storage, session, append } = await sessionFixture();
    try {
      for (let n = 1; n <= 6; n++) await append(`turn-${n}`, n);
      expect(await publishPrefix(storage, session, 3)).toBe('published');
      await fixture.database.execute(sql);
      expect(await checkpointCount(fixture.database)).toBe(1);
      expect(
        await storage.readPromptCheckpoint(session.id, 0, route, signal),
      ).toMatchObject({ status: 'current' });
    } finally {
      fixture.close();
    }
  },
);

test.each(['owner retirement', 'cancellation'] as const)(
  'rolls back the selection and discard together on %s',
  interruption =>
    withPromptSessionConnections(async ({ storage, session }, _second, db) => {
      const key = { sessionId: session.id, version: 0, routeKey: route };
      const original = await storage.selectPromptRoute(key, signal);
      expect(original).toBeTruthy();
      expect(await publishPrefix(storage, session, 16, route, original!)).toBe(
        'published',
      );
      let current = true;
      const controller = new AbortController();
      const interrupted = createConversationPromptCheckpoints(
        interruptAfterInsert(db, () => {
          if (interruption === 'cancellation') controller.abort();
          else current = false;
        }),
        async () => {},
        () => current,
      );
      expect(
        await interrupted.selectPromptRoute(
          { ...key, routeKey: 'other-route' },
          controller.signal,
        ),
      ).toBeNull();
      expect(await storage.promptRouteIsCurrent(key, original!)).toBe(true);
      expect(await storedPayload(db)).toEqual([
        'Synthetic summary of the covered prefix.',
      ]);
    }),
);
