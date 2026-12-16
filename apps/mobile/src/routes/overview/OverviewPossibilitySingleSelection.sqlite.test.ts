import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { savedReportIdentity } from '../../storage/savedReportIdentity';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
const older = '2026-10-05T00:00:00.000Z';
const newer = '2026-10-06T00:00:00.000Z';
const activeLease = { id: 'active', version: 0 };
async function fixture() {
  const connection = openSqliteTestDatabase(':memory:');
  const raw = connection.database;
  let listening = false;
  let admitted = true;
  let retireOnBody = false;
  let transactions = 0;
  const sql: string[] = [];
  const bodyIds: unknown[] = [];
  const track = (query: string, args?: readonly unknown[]) => {
    if (!listening) return;
    sql.push(query);
    if (query.includes('AS checkpoint_question')) {
      bodyIds.push(args?.[0]);
      if (retireOnBody) admitted = false;
    }
  };
  const database = guardedNativeDatabase({
    execute: (query, args) => {
      track(query, args);
      return raw.execute(query, args);
    },
    transaction: work => {
      if (listening) transactions++;
      return raw.transaction(tx =>
        work({
          ...tx,
          execute(query, args) {
            track(query, args);
            return tx.execute(query, args);
          },
        }),
      );
    },
  });
  try {
    await prepareBorrowedDatabase(database);
    const store = createConversationArtifactStorage(database);
    const generation = await store.currentGeneration();
    for (const id of ['active', 'previous'])
      await store.createSession(id, generation);
    const seed = async (
      sessionId: string,
      id: string,
      createdAt: string,
      sessionVersion = 0,
    ) => {
      const identity = {
        sessionId,
        id,
        createdAt,
        sessionVersion,
        question: 'Synthetic report choice',
      };
      await store.startRequest(identity);
      await store.append({
        ...identity,
        status: 'complete',
        entryIntent: 'possibilities',
        providerId: 'synthetic',
        modelId: 'synthetic',
        answer: 'Synthetic saved body for ' + id,
        sources: [],
        citations: [],
      });
    };
    const owns = (candidate: SqlDatabase) => admitted && candidate === database;
    return {
      database,
      close: connection.close,
      generation,
      seed,
      sql,
      bodyIds,
      get transactions() {
        return transactions;
      },
      read(
        stamp?: { artifactId: string; createdAt: string },
        inputLease = activeLease,
      ) {
        listening = true;
        const exact = jest.fn();
        const shown = jest.fn();
        const promise = readOverviewPossibilitySelection({
          database,
          activeLease: inputLease,
          signal: new AbortController().signal,
          stamp,
          isCurrentDatabase: owns,
          retireSelection: jest.fn(),
          overviewContinuity: { owns },
          observeExactOriginal: exact,
          observeShown: shown,
        });
        return { promise, exact, shown };
      },
      retireOnBody() {
        retireOnBody = true;
      },
    };
  } catch (error) {
    connection.close();
    throw error;
  }
}

test('exact earlier report display does not rerank or decode the same saved original twice', async () => {
  const f = await fixture();
  try {
    await f.seed('active', 'older', older);
    await f.seed('previous', 'newer', newer);
    const read = f.read();
    const detail = await read.promise;
    expect(detail?.paragraphs).toEqual(['Synthetic saved body for newer']);
    expect(detail?.conversationSources).toBeUndefined();
    expect(savedReportIdentity(detail!)).toBeUndefined();
    expect(f.sql).toHaveLength(5);
    expect(read.exact).not.toHaveBeenCalled();
    expect(read.shown).toHaveBeenCalledWith('previous', 'newer');
  } finally {
    f.close();
  }
});
test.each(['valid', 'checkpoint mismatch', 'archive replaced'] as const)(
  'active older exact stamp remains selected, newer %s',
  async newerState => {
    const f = await fixture();
    try {
      await f.seed('active', 'older', older);
      await f.seed('active', 'newer', newer);
      const corrupt = {
        valid: null,
        // The exact body proof compares the persisted question with the checkpoint.
        'checkpoint mismatch': `UPDATE conversation_requests SET question='Wrong checkpoint' WHERE id='newer'`,
        // Archive replacement retires the row before the exact body proof.
        'archive replaced': `UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.id','wrong') WHERE id='newer'`,
      }[newerState];
      if (corrupt) await f.database.execute(corrupt, []);
      const stamp = { artifactId: 'older', createdAt: older };
      const read = f.read(stamp);
      expect((await read.promise)?.paragraphs).toEqual([
        'Synthetic saved body for older',
      ]);
      expect(read.shown).toHaveBeenCalledWith('active', 'older');
      expect(read.exact).toHaveBeenCalledWith(expect.any(String), stamp);
      expect(f.transactions).toBe(1);
      expect(f.bodyIds).toEqual(
        newerState === 'archive replaced' ? ['older'] : ['newer', 'older'],
      );
    } finally {
      f.close();
    }
  },
);
test.each(['active', 'previous'] as const)(
  'stamped Overview decodes the global winner once (%s)',
  async winningSession => {
    const f = await fixture();
    try {
      const isActive = winningSession === 'active';
      const artifactId = isActive ? 'newer' : 'older';
      const createdAt = isActive ? newer : older;
      await f.seed('active', artifactId, createdAt);
      if (!isActive) await f.seed('previous', 'newer', newer);
      const read = f.read({ artifactId, createdAt });
      const detail = await read.promise;
      expect(detail?.paragraphs).toEqual(['Synthetic saved body for newer']);
      expect(read.shown).toHaveBeenCalledTimes(1);
      expect(read.shown).toHaveBeenCalledWith(winningSession, 'newer');
      if (isActive) {
        expect(read.exact).toHaveBeenCalledWith(expect.any(String), {
          artifactId,
          createdAt,
        });
        expect(savedReportIdentity(detail!)).toMatchObject({ id: artifactId });
      } else {
        expect(read.exact).not.toHaveBeenCalled();
        expect(savedReportIdentity(detail!)).toBeUndefined();
        expect(detail?.conversationSources).toBeUndefined();
      }
      expect(f.transactions).toBe(1);
      expect(f.bodyIds).toEqual(['newer']);
      expect(
        f.sql.filter(
          query =>
            query.includes('UNION ALL') && query.includes('a.result_json'),
        ),
      ).toHaveLength(1);
    } finally {
      f.close();
    }
  },
);
test('hidden earlier winner stays hidden and wrong current version cannot adopt or claim absence', async () => {
  const f = await fixture();
  try {
    await f.seed('active', 'older', older);
    await f.seed('previous', 'newer', newer);
    await f.database.execute(
      'UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = ?',
      ['previous'],
    );
    const read = f.read();
    const body = await read.promise;
    expect(body?.paragraphs).toEqual(['Synthetic saved body for older']);
    expect(read.shown).toHaveBeenCalledWith('active', 'older');
    expect(savedReportIdentity(body!)).toEqual({
      database: f.database,
      id: 'older',
      createdAt: older,
      kind: 'possibilities',
      version: JSON.stringify(['active', 0, f.generation]),
    });
    const wrong = f.read(undefined, { id: 'active', version: 1 });
    await expect(wrong.promise).rejects.toThrow();
    expect(wrong.exact).not.toHaveBeenCalled();
    expect(wrong.shown).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
test('true absence needs the exact session and route retirement while reading publishes nothing', async () => {
  const f = await fixture();
  try {
    expect(await f.read().promise).toBeNull();
    await expect(
      f.read(undefined, { id: 'missing', version: 0 }).promise,
    ).rejects.toThrow();
    await f.seed('active', 'older', older);
    f.retireOnBody();
    const read = f.read();
    await expect(read.promise).rejects.toThrow();
    expect(read.exact).not.toHaveBeenCalled();
    expect(read.shown).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
