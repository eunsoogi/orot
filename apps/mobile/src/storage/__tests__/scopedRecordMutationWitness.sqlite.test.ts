import {
  settledRecordMutation,
  acquireIndependentReadEpoch,
  acquireWorkoutReadEpoch,
  acquireSettledRecentDisplayEpoch,
} from '../protectedReadLease';
import { createScopedRecordMutationWitness } from '../scopedRecordMutationWitness';
import {
  inside,
  outside,
  observation,
  fixture,
  arm,
  check,
  rules,
  untouched,
  type Witness,
} from '../testSupport/scopedMutationWitnessFixture';

test.each([
  'outside edit',
  'outside delete',
  'unrelated conversation',
  'inside edit',
  'inside delete',
  'edit ABA',
  'delete ABA',
  'new ABA',
  'unknown table',
  'unknown control',
  'reserved metadata',
  'replace',
  'rollback',
  'other connection',
] as const)('scope witness classifies actual SQLite event: %s', async mode => {
  const f = await fixture();
  let witness: Witness | undefined;
  try {
    const armed = await arm(f.database);
    witness = armed.witness;
    const { repository, database } = f;
    const put = (record: typeof inside) =>
      repository.put('health_observation', record);
    const remove = async (id: string) =>
      expect(await repository.delete('health_observation', id)).toBe(true);
    if (mode === 'outside edit')
      await put(observation(outside.id, outside.effectiveAt, 90));
    if (mode === 'outside delete') await remove(outside.id);
    if (mode === 'unrelated conversation')
      await database.execute(
        "INSERT INTO conversation_artifacts VALUES ('synthetic-answer','{}')",
      );
    if (mode === 'inside edit' || mode === 'edit ABA')
      await put(observation(inside.id, inside.effectiveAt, 90));
    if (mode === 'edit ABA') await put(inside);
    if (mode === 'inside delete' || mode === 'delete ABA')
      await remove(inside.id);
    if (mode === 'delete ABA') await put(inside);
    if (mode === 'new ABA') {
      await put(observation('synthetic-new', inside.effectiveAt));
      await remove('synthetic-new');
    }
    if (mode === 'unknown table')
      await database.execute("INSERT INTO unknown_records VALUES ('unknown')");
    if (mode === 'unknown control') {
      await database.execute('PRAGMA recursive_triggers = OFF');
      await repository.put('health_observation', outside);
    }
    if (mode === 'reserved metadata')
      await database.execute(
        'UPDATE temp.orot_scope_flags SET touched=0 WHERE id=-1',
      );
    if (mode === 'replace') {
      if (!outside.recordedAt)
        throw new Error('Synthetic recorded time missing.');
      await database.execute(
        'INSERT OR REPLACE INTO health_observations VALUES (?,?,?,?,?)',
        [
          inside.id,
          outside.effectiveAt,
          outside.recordedAt,
          outside.ingestedAt,
          JSON.stringify({ ...outside, id: inside.id }),
        ],
      );
    }
    if (mode === 'rollback')
      await expect(
        database.transaction(async tx => {
          await tx.execute('DELETE FROM health_observations WHERE id=?', [
            outside.id,
          ]);
          throw new Error('synthetic rollback');
        }),
      ).rejects.toThrow('synthetic rollback');
    if (mode === 'other connection')
      f.sibling.exec(
        "DELETE FROM health_observations WHERE id='synthetic-outside'",
      );
    const status = await check(armed, database);
    if (untouched(mode)) expect(status).toBe('current');
    else if (
      [
        'inside edit',
        'inside delete',
        'edit ABA',
        'delete ABA',
        'new ABA',
      ].includes(mode)
    )
      expect(status).toBe('changed');
    else expect(status).toBe('unavailable');
    if (mode.endsWith('ABA'))
      expect(await repository.get('health_observation', inside.id)).toEqual(
        inside,
      );
  } finally {
    await witness?.dispose();
    f.close();
  }
});

test('two independent scopes share accounting and only the touched scope ends', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    const b = await arm(
      f.database,
      rules('2035-01-01T08:00:00Z', '2035-01-01T10:00:00Z'),
    );
    const signal = new AbortController().signal;
    await f.repository.delete('health_observation', inside.id);
    expect(await check(a, f.database, signal)).toBe('changed');
    expect(await check(b, f.database, signal)).toBe('current');
    await a.witness.dispose();
    expect(await check(b, f.database, signal)).toBe('current');
    await b.witness.dispose();
    expect(
      (
        await f.database.execute(
          "SELECT name FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
        )
      ).rows,
    ).toEqual([]);
  } finally {
    f.close();
  }
});

test('borrowed exact writer, cancellation and retired owner fail closed', async () => {
  const f = await fixture();
  let current = true;
  try {
    const epoch = settledRecordMutation(f.database)!;
    const readers = [
      acquireIndependentReadEpoch(f.database),
      acquireWorkoutReadEpoch(f.database),
      acquireSettledRecentDisplayEpoch(f.database),
    ];
    const a = await arm(f.database, rules(), () => current);
    expect(a.epoch).toBe(epoch);
    expect(readers.map(r => r?.current())).toEqual([true, true, true]);
    expect(
      await a.witness.current({
        signal: new AbortController().signal,
        fromEpoch: epoch - 1,
        toEpoch: epoch,
      }),
    ).toBe('unavailable');
    const controller = new AbortController();
    await f.database.transaction(async tx => {
      expect(await check(a, f.database, controller.signal, tx)).toBe('current');
    });
    controller.abort();
    expect(await check(a, f.database, controller.signal)).toBe('cancelled');
    current = false;
    expect(await check(a, f.database)).toBe('unavailable');
    await a.witness.dispose();
    expect(settledRecordMutation(f.database)).toBe(epoch);
    expect(readers.map(r => r?.current())).toEqual([true, true, true]);
    readers.forEach(r => r?.dispose());
  } finally {
    f.close();
  }
});

test('an unowned stock adapter cannot create the native witness', async () => {
  const f = await fixture(false);
  try {
    await f.database.transaction(async tx => {
      expect(
        await createScopedRecordMutationWitness(
          f.database,
          tx,
          rules(),
          () => true,
        ),
      ).toBeUndefined();
    });
  } finally {
    f.close();
  }
});
