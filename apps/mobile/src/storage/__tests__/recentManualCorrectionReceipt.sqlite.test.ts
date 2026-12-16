import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  installRecentManualNoteTapSchema,
  readRecentManualNoteCorrectionStamp,
  readRecentManualNoteTipStamps,
} from '../recentManualNoteTapSchema';

test('the actual correction writer captures its successor before commit; same-ID replacement cannot inherit that stamp', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const { database } = f;
  const original = 'conversation-local-memory:synthetic-original';
  let calls = 0;
  const history = createManualHistoryRepository(database, {
    createId: () => (calls++ ? 'synthetic-successor' : original),
    clock: () => '2026-12-12T01:00:00.000Z',
  });
  const draft = {
    kind: 'note',
    title: 'Synthetic note',
    details: 'Synthetic original body',
    effectiveDate: { status: 'unknown' },
  } as const;
  await withMigratedConnection(f, async () => {
    await database.transaction(installRecentManualNoteTapSchema);
    await history.create(draft);
    const old = (await readRecentManualNoteTipStamps(database, [original])).get(
      original,
    )!;
    let captured: string | undefined;
    const committed = await history.correct(original, draft, async (tx, id) => {
      captured = await readRecentManualNoteCorrectionStamp(
        tx,
        original,
        old,
        id,
      );
    });
    expect(captured).toBeDefined();
    const [row] = (
      await database.execute(
        'SELECT * FROM manual_history_entries WHERE id=?',
        [committed.id],
      )
    ).rows;
    const fields = [
      'id',
      'entry_kind',
      'effective_date',
      'date_known',
      'recorded_at',
      'ingested_at',
      'supersedes_id',
      'payload_json',
    ];
    await database.transaction(async tx => {
      await tx.execute('DELETE FROM manual_history_entries WHERE id=?', [
        committed.id,
      ]);
      await tx.execute(
        'INSERT INTO manual_history_entries (' +
          fields.join(',') +
          ') VALUES (?,?,?,?,?,?,?,?)',
        fields.map(key => row![key]!),
      );
    });
    // Same ID, direct predecessor and actual identical bytes: old receipt is not current.
    expect(
      (await readRecentManualNoteTipStamps(database, [committed.id])).get(
        committed.id,
      ),
    ).not.toBe(captured);
  });
});

test('certified correction authorization refuses a replaced original inside the writer before insert', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const { database } = f;
  const id = 'conversation-local-memory:synthetic-original';
  const history = createManualHistoryRepository(database, {
    createId: () => id,
    clock: () => '2026-12-12T01:00:00.000Z',
  });
  const draft = {
    kind: 'note',
    title: 'Synthetic note',
    details: 'Synthetic original body',
    effectiveDate: { status: 'unknown' },
  } as const;
  await withMigratedConnection(f, async () => {
    await database.transaction(installRecentManualNoteTapSchema);
    await history.create(draft);
    const original = (await readRecentManualNoteTipStamps(database, [id])).get(
      id,
    );
    await history.delete(id);
    await history.create({ ...draft, title: 'Synthetic replacement' });
    const capture = jest.fn();
    await expect(
      history.correct(
        id,
        draft,
        capture,
        async tx =>
          (await readRecentManualNoteTipStamps(tx, [id])).get(id) === original,
      ),
    ).rejects.toThrow('The selected manual history entry changed.');
    expect(capture).not.toHaveBeenCalled();
    expect((await history.history(id)).map(row => row.title)).toEqual([
      'Synthetic replacement',
    ]);
  });
});
