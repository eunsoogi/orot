import { publishCarriedSummary } from '../carriedSummaryStore';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import {
  conversationProcess,
  setupConversationSessionStarts,
} from '../conversationSessionStarts';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  publishPrefix,
  route,
  sessionFixture,
  signal,
  selectForModel,
  withPromptCheckpointFile,
} from '../testSupport/promptCheckpointSessions';

const model = { providerId: 'synthetic', modelId: 'synthetic' };
const known = conversationProcess.id;
afterEach(() => {
  conversationProcess.id = known;
});
type Storage = ReturnType<typeof createConversationArtifactStorage>;
const enter = (storage: Storage, next = model) =>
  storage.continuousSession(next, 'next', new Date().toISOString(), signal);
const newProcess = () => {
  conversationProcess.id += '+';
};
async function opened() {
  const f = await sessionFixture();
  const { database } = f.fixture;
  await selectForModel(database, f.session.id, model);
  await enter(f.storage);
  for (const n of [1, 2]) await f.append(`turn-${n}`, n);
  const read = async (requestId?: string) =>
    (await f.storage.readEligiblePromptSession(
      f.session.id,
      0,
      signal,
      requestId,
    ))!.map(turn => turn.id);
  const starts = async () =>
    (await database.execute('SELECT * FROM conversation_session_starts')).rows
      .length;
  const publish = async (
    claims: string[],
    turn: string,
    previousToken?: string,
  ) => {
    const done = await publishCarriedSummary(database, {
      ...(previousToken ? { previousToken } : {}),
      claims,
      sources: [
        { kind: 'turn', id: turn, revision: '', sessionId: f.session.id },
      ],
      settled: [],
      createdAt: '2026-12-02T00:00:00.000Z',
    });
    expect(done).toBe(true);
    const { rows } = await database.execute('SELECT body FROM carried_summary');
    return String(JSON.parse(String(rows[0]!.body)).token);
  };
  return { ...f, database, read, starts, publish };
}

test('only a new process or another model starts a session', async () => {
  const f = await opened();
  try {
    expect(await f.starts()).toBe(1);
    // Returning, switching apps and unlocking open the conversation again.
    for (let i = 0; i < 3; i++) await enter(f.storage);
    expect(await f.starts()).toBe(1);
    expect(await f.read()).toEqual(['turn-1', 'turn-2']);

    newProcess();
    await enter(f.storage);
    expect(await f.starts()).toBe(2);
    expect(await f.read()).toEqual([]);
    // Apps that said nothing leave no further start behind.
    newProcess();
    await enter(f.storage);
    expect(await f.starts()).toBe(2);

    // The date can go back between two starts.
    await f.append('turn-0', 0);
    expect(await f.read()).toEqual(['turn-0']);
    const other = await enter(f.storage, { ...model, modelId: 'other' });
    expect(other.id).not.toBe(f.session.id);
    expect(await f.starts()).toBe(3);
  } finally {
    f.fixture.close();
  }
});

test('a question that the end of the app cut stays in the session it was asked in', async () => {
  const f = await opened();
  try {
    await f.storage.startRequest({
      id: 'cut',
      sessionId: f.session.id,
      sessionVersion: 0,
      question: 'Synthetic question',
      createdAt: '2026-12-01T00:03:00.000Z',
    });
    newProcess();
    await enter(f.storage);
    await f.append('turn-4', 4);
    expect(await f.read('cut')).toEqual(['turn-1', 'turn-2']);
    // The same for the four latest turns that need no summary.
    const recent = await f.storage.readProtectedPromptHistoryWindow(
      f.session.id,
      0,
      [],
      signal,
    );
    expect(recent?.turns.map(turn => turn.id)).toEqual(['turn-4']);
    expect(recent?.hasOlderEligibleTurns).toBe(false);
    // The app can still read the earlier turns by name.
    const named = await f.storage.readProtectedPromptHistoryWindow(
      f.session.id,
      0,
      ['turn-1'],
      signal,
    );
    expect(named?.turns.map(turn => turn.id)).toEqual(['turn-1']);
  } finally {
    f.fixture.close();
  }
});

test('the summary of a long session is not loaded in the next one, which stores its own', async () => {
  const f = await opened();
  try {
    for (let n = 3; n <= 8; n++) await f.append(`turn-${n}`, n);
    expect(await publishPrefix(f.storage, f.session, 4)).toBe('published');
    newProcess();
    await enter(f.storage);
    for (let n = 11; n <= 18; n++) await f.append(`turn-${n}`, n);
    const read = (requestId?: string) =>
      f.storage.readPromptCheckpoint(f.session.id, 0, route, signal, requestId);
    expect(await read()).toMatchObject({ status: 'absent' });
    // A question of the session before still finds it.
    expect(await read('turn-8')).toMatchObject({
      status: 'current',
      payload: 'Synthetic summary of the covered prefix.',
    });
    const generation = (await f.storage.selectPromptRoute(
      { sessionId: f.session.id, version: 0, routeKey: route },
      signal,
    ))!;
    expect(
      await publishPrefix(f.storage, f.session, 4, route, generation),
    ).toBe('published');
    expect(await read()).toMatchObject({
      status: 'current',
      prefix: { count: 4 },
    });
  } finally {
    f.fixture.close();
  }
});

test('a session keeps the summary it started with until a source is deleted', async () => {
  const f = await opened();
  try {
    const token = await f.publish(['Erste Zusammenfassung'], 'turn-1');
    expect(await f.storage.readSessionSummary(f.session.id)).toBeUndefined();
    newProcess();
    await enter(f.storage);
    await f.append('turn-3', 3);
    await f.publish(['Zweite Zusammenfassung'], 'turn-3', token);
    expect(await f.storage.readSessionSummary(f.session.id)).toEqual([
      'Erste Zusammenfassung',
    ]);
    newProcess();
    await enter(f.storage);
    expect(await f.storage.readSessionSummary(f.session.id)).toEqual([
      'Zweite Zusammenfassung',
    ]);
    // A question of the session before keeps the block of that session.
    expect(await f.storage.readSessionSummary(f.session.id, 'turn-3')).toEqual([
      'Erste Zusammenfassung',
    ]);
    await f.database.execute(
      "INSERT INTO conversation_deleted_artifacts VALUES ('turn-1')",
    );
    for (const request of [undefined, 'turn-3'])
      expect(
        await f.storage.readSessionSummary(f.session.id, request),
      ).toBeUndefined();
    const { rows } = await f.database.execute(
      "SELECT 1 FROM carried_session_summaries WHERE body LIKE '%Zusammenfassung%'",
    );
    expect(rows).toEqual([]);
  } finally {
    f.fixture.close();
  }
});

test('a later start of the app changes no schema, and only a use of the conversation writes', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await sessionFixture(path);
    await selectForModel(first.fixture.database, first.session.id, model);
    await enter(first.storage);
    await first.append('turn-1', 1);
    first.fixture.close();
    const again = createHealthEvidenceTestDatabase(path);
    try {
      const state = async () =>
        JSON.stringify([
          (await again.database.execute('PRAGMA schema_version')).rows,
          (await again.database.execute('SELECT total_changes() AS n')).rows,
        ]);
      const before = await state();
      await again.database.transaction(setupConversationSessionStarts);
      expect(await state()).toBe(before);
      const kept = 'SELECT * FROM conversation_artifacts';
      const rows = (await again.database.execute(kept)).rows;
      newProcess();
      await enter(createConversationArtifactStorage(again.database));
      expect((await again.database.execute(kept)).rows).toEqual(rows);
    } finally {
      again.close();
    }
  });
});

test('deleting a conversation removes its starts', async () => {
  const f = await opened();
  try {
    newProcess();
    await enter(f.storage);
    await f.storage.deleteSession(f.session.id);
    for (const table of ['starts', 'turns'])
      expect(
        (
          await f.database.execute(
            `SELECT 1 FROM conversation_session_${table} WHERE session_id = ?`,
            [f.session.id],
          )
        ).rows,
      ).toEqual([]);
  } finally {
    f.fixture.close();
  }
});
