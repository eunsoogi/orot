import {
  createManualHistoryRepository,
  isLocalConversationMemoryId,
} from '@orot/storage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createOrdinaryConversationMemoryEnrollmentStore } from '../ordinaryConversationMemoryEnrollment';
import {
  saveSpokenStatement,
  type SpokenStatementSave,
} from '../spokenStatementSave';

const statement = '저는 매일 책을 읽어요.';
const input: SpokenStatementSave = {
  requestId: 'live-statement:synthetic',
  sessionId: 'synthetic-call-session',
  sessionVersion: 0,
  line: `${statement} 이거 기억해 줘.`,
  statement,
  localOnly: true,
  current: () => true,
};

async function withSession(
  run: (f: {
    save(
      change?: Partial<SpokenStatementSave>,
      signal?: AbortSignal,
    ): Promise<string>;
    storage: ReturnType<typeof createConversationArtifactStorage>;
    history: ReturnType<typeof createManualHistoryRepository>;
    database: Awaited<ReturnType<typeof healthContextFixture>>['database'];
  }) => Promise<void>,
) {
  const f = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(f.database);
    await storage.createSession(
      input.sessionId,
      await storage.currentGeneration(),
    );
    await run({
      storage,
      database: f.database,
      history: createManualHistoryRepository(f.database),
      save: (change, signal = new AbortController().signal) =>
        saveSpokenStatement(f.database, { ...input, ...change }, signal),
    });
  } finally {
    f.close();
  }
}

test.each([true, false])(
  'keeps the transcript’s words once, however often the save repeats (local only: %s)',
  localOnly =>
    withSession(async ({ save, history }) => {
      const id = await save({ localOnly });
      expect(isLocalConversationMemoryId(id)).toBe(localOnly);
      // Another save tool and a grown transcript line name the same statement.
      expect(
        await save({ localOnly: !localOnly, line: `${input.line} 고마워.` }),
      ).toBe(id);
      expect((await history.list()).map(entry => entry.details)).toEqual([
        statement,
      ]);
    }),
);

test.each([
  ['words the transcript lacks', { statement: '저는 매일 영화를 봐요.' }],
  ['a retired call', { current: () => false }],
  ['another conversation', { sessionId: 'foreign' }],
  ['an expired conversation version', { sessionVersion: 1 }],
])('writes nothing for %s', (_, change) =>
  withSession(async ({ save, history }) => {
    await expect(save(change)).rejects.toThrow();
    expect(await history.list()).toEqual([]);
  }),
);

test('a call that ends during the write leaves nothing', () =>
  withSession(async ({ save, history }) => {
    let checks = 0;
    await expect(save({ current: () => ++checks < 2 })).rejects.toThrow();
    expect(checks).toBe(2);
    const ended = new AbortController();
    ended.abort();
    await expect(save({}, ended.signal)).rejects.toThrow();
    expect(await history.list()).toEqual([]);
  }));

test('a deleted entry or conversation is never written again', () =>
  withSession(async ({ save, storage, database, history }) => {
    const id = await save();
    await database.execute('DELETE FROM manual_history_entries WHERE id = ?', [
      id,
    ]);
    await expect(save()).rejects.toThrow('removed or changed');
    await storage.deleteSession(input.sessionId);
    await expect(save()).rejects.toThrow('no longer owns');
    expect(await history.list()).toEqual([]);
  }));

test('the automatic-save setting is proven again in the write', () =>
  withSession(async ({ save, database, history }) => {
    const deviceEpoch = 'a'.repeat(64);
    const enrollment = createOrdinaryConversationMemoryEnrollmentStore(
      database,
      'authored-routine',
    );
    const receipt = await enrollment.replace(
      await enrollment.read(),
      deviceEpoch,
      () => true,
    );
    const standingApproval = {
      scope: 'authored-routine' as const,
      generation: receipt.generation,
      deviceEpoch,
      current: () => true,
    };
    const spoken = { line: statement, standingApproval };
    await enrollment.replace(receipt, null, () => true);
    await expect(save(spoken)).rejects.toThrow('no longer owns');
    expect(await history.list()).toEqual([]);
    const renewed = await enrollment.replace(
      await enrollment.read(),
      deviceEpoch,
      () => true,
    );
    await save({
      ...spoken,
      standingApproval: { ...standingApproval, generation: renewed.generation },
    });
    expect(await history.list()).toHaveLength(1);
  }));
