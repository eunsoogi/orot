import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';

const syntheticAnswer = 'Synthetic assistant answer';

async function fixture(databasePath?: string) {
  const f = await setup(databasePath);
  try {
    await f.save('target', {
      answer: syntheticAnswer,
      entryIntent: 'possibilities',
    });
    await f.save('other', { entryIntent: 'possibilities' });
    const rows = await listGeneratedReports(f.db);
    const row = rows.find(candidate => candidate.id === 'target');
    if (!row) throw new Error('Synthetic report did not enter the catalog.');
    return { f, row };
  } catch (error) {
    f.close();
    throw error;
  }
}

test('confirmed deletion removes the exact answer and its projections, preserving peers and sources', async () => {
  const { f, row } = await fixture();
  try {
    await f.db.execute('PRAGMA foreign_keys = OFF');
    const peer = await f.db.execute(
      "SELECT * FROM conversation_artifacts WHERE id='other'",
    );
    const observations = await f.db.execute(
      'SELECT * FROM health_observations',
    );
    expect((await f.display(['target']))[0]).not.toBeNull();
    expect((await listRecentMaterial(f.db)).map(item => item.id)).toContain(
      'target',
    );
    const confirm = await prepareConversationCatalogRemoval(f.db, row, {
      current: () => true,
      confirmProtected: async () => true,
    });
    expect(await confirm?.()).toBe(true);
    expect(await confirm?.()).toBe(false);
    expect((await listGeneratedReports(f.db)).map(item => item.id)).toEqual([
      'other',
    ]);
    expect((await listRecentMaterial(f.db)).map(item => item.id)).toEqual([
      'other',
    ]);
    expect(await f.display(['target'])).toEqual([
      {
        status: 'authored',
        id: 'target',
        sessionId: 'selected',
        question: 'Synthetic question',
        createdAt: row.createdAt,
      },
    ]);
    expect(
      await f.db.execute('SELECT * FROM conversation_artifacts'),
    ).toMatchObject({
      rows: peer.rows,
    });
    expect(await f.db.execute('SELECT * FROM health_observations')).toEqual(
      observations,
    );
    expect(
      await f.db.execute(
        "SELECT id FROM conversation_requests WHERE id='target'",
      ),
    ).toMatchObject({ rows: [] });
    expect(
      await f.db.execute(
        "SELECT id FROM conversation_deleted_artifacts WHERE id='target'",
      ),
    ).toMatchObject({ rows: [{ id: 'target' }] });
  } finally {
    f.close();
  }
});

test('rolls back the original and the deletion fence if a dependent cleanup fails', async () => {
  const { f, row } = await fixture();
  try {
    await f.db
      .execute(`CREATE TRIGGER fail_material_cleanup BEFORE DELETE ON conversation_requests
      WHEN OLD.id='target' BEGIN SELECT RAISE(ABORT, 'synthetic cleanup failure'); END`);
    const confirm = await prepareConversationCatalogRemoval(f.db, row, {
      current: () => true,
      confirmProtected: async () => true,
    });
    await expect(confirm?.()).rejects.toThrow('synthetic cleanup failure');
    expect((await f.display(['target']))[0]).not.toBeNull();
    expect((await listRecentMaterial(f.db)).map(item => item.id)).toContain(
      'target',
    );
    expect(
      await f.db.execute(
        "SELECT id FROM conversation_deleted_artifacts WHERE id='target'",
      ),
    ).toMatchObject({ rows: [] });
  } finally {
    f.close();
  }
});

test('cancel, denied proof and stale session version cannot remove a row', async () => {
  const { f, row } = await fixture();
  try {
    let current = true;
    let positive = true;
    const authority = {
      current: () => current,
      confirmProtected: async () => positive,
    };
    const cancel = await prepareConversationCatalogRemoval(
      f.db,
      row,
      authority,
    );
    current = false;
    expect(await cancel?.()).toBe(false);
    current = true;
    const denied = await prepareConversationCatalogRemoval(
      f.db,
      row,
      authority,
    );
    positive = false;
    expect(await denied?.()).toBe(false);
    positive = true;
    const stale = await prepareConversationCatalogRemoval(f.db, row, authority);
    await f.db.execute(
      'UPDATE conversation_artifact_sessions SET version=version+1',
    );
    expect(await stale?.()).toBe(false);
    expect((await listGeneratedReports(f.db)).map(item => item.id)).toContain(
      'target',
    );
  } finally {
    f.close();
  }
});

test('keeps deletion after reopening the same file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-generated-catalog-'));
  const path = join(directory, 'records.sqlite');
  try {
    const { f, row } = await fixture(path);
    try {
      const remove = await prepareConversationCatalogRemoval(f.db, row, {
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(await remove?.()).toBe(true);
    } finally {
      f.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      expect(
        (await listGeneratedReports(reopened.database)).map(item => item.id),
      ).toEqual(['other']);
      const oldReader = await reopened.database.execute(
        "SELECT json_extract(result_json,'$.answer') AS answer FROM conversation_artifacts WHERE id=?",
        [row.id],
      );
      expect(oldReader.rows).toEqual([]);
      expect(
        (await listRecentMaterial(reopened.database)).map(item => item.id),
      ).toEqual(['other']);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test('refuses unknown, empty, or attachment-backed checkpoints without deleting their result', async () => {
  const { f, row } = await fixture();
  try {
    const input = await f.db.execute(
      "SELECT input_json, question FROM conversation_requests WHERE id='target'",
    );
    for (const [changedQuestion, changedInput] of [
      ['', null],
      ['Different noncanonical input', null],
      [input.rows[0].question, '{"ocr":{}}'],
    ]) {
      await f.db.execute(
        "UPDATE conversation_requests SET question=?, input_json=? WHERE id='target'",
        [changedQuestion, changedInput],
      );
      const remove = await prepareConversationCatalogRemoval(f.db, row, {
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(remove).toBeUndefined();
      expect(
        (
          await f.db.execute(
            "SELECT id FROM conversation_artifacts WHERE id='target'",
          )
        ).rows,
      ).toHaveLength(1);
      expect(
        (
          await f.db.execute(
            "SELECT id FROM conversation_deleted_artifacts WHERE id='target'",
          )
        ).rows,
      ).toEqual([]);
    }
  } finally {
    f.close();
  }
});
