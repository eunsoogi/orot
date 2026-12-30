import {
  ownedScopedRecordEpoch,
  ownedTransactionCommit,
} from '../scopedMutationControl';
import {
  arm,
  check,
  fixture,
  inside,
  outside,
  observation,
} from '../testSupport/scopedMutationWitnessFixture';

test.each(['sealed', 'unproved', 'external'] as const)(
  'original scope after actual native explicit commit rejection: %s',
  async mode => {
    const f = await fixture();
    const first = await arm(f.database);
    const signal = new AbortController().signal;
    try {
      const failCommit = () =>
        expect(
          f.database.transaction(async tx => {
            await tx.execute('DELETE FROM health_observations WHERE id=?', [
              outside.id,
            ]);
            if (mode !== 'unproved') {
              expect(
                await first.witness.current({
                  signal,
                  fromEpoch: first.epoch,
                  toEpoch: ownedScopedRecordEpoch(tx, first.witness.owner)!,
                  transaction: tx,
                }),
              ).toBe('current');
            }
            const commit = ownedTransactionCommit(tx);
            expect(commit).toBeDefined();
            commit!(() => {});
          }),
        ).rejects.toThrow('synthetic native sealed rejection');
      let faults = 0;
      f.hooks.beforeCommit = () => {
        faults++;
        throw new Error('synthetic native sealed rejection');
      };
      await failCommit();
      delete f.hooks.beforeCommit;
      expect(faults).toBe(1);
      expect(await f.repository.get('health_observation', outside.id)).toEqual(
        outside,
      );
      if (mode === 'external') {
        f.sibling.exec(
          "DELETE FROM health_observations WHERE id='synthetic-outside'",
        );
        expect(await check(first, f.database)).toBe('unavailable');
      } else if (mode === 'unproved') {
        expect(await check(first, f.database)).toBe('unavailable');
      } else {
        expect(await check(first, f.database)).toBe('current');
        const second = await arm(f.database);
        try {
          f.hooks.beforeCommit = () => {
            faults++;
            throw new Error('synthetic native sealed rejection');
          };
          await failCommit();
          delete f.hooks.beforeCommit;
          expect(faults).toBe(2);
          expect(
            await f.repository.get('health_observation', outside.id),
          ).toEqual(outside);
          expect(await check(first, f.database)).toBe('current');
          expect(await check(second, f.database)).toBe('current');
          await f.repository.put(
            'health_observation',
            observation(inside.id, inside.effectiveAt, 99),
          );
          await f.repository.put('health_observation', inside);
          expect(await check(first, f.database)).toBe('changed');
          expect(await check(second, f.database)).toBe('changed');
        } finally {
          delete f.hooks.beforeCommit;
          await second.witness.dispose();
        }
      }
    } finally {
      delete f.hooks.beforeCommit;
      await first.witness.dispose();
      f.close();
    }
  },
);

test('an active witness does not add statements before a stock read-only transaction', async () => {
  const f = await fixture();
  const a = await arm(f.database);
  const statements: string[] = [];
  try {
    f.hooks.beforeStatement = sql => statements.push(sql);
    await f.database.transaction(async tx => {
      expect(
        (await tx.execute('SELECT id FROM health_observations')).rows,
      ).toHaveLength(2);
    });
    delete f.hooks.beforeStatement;
    expect(statements).toEqual(['SELECT id FROM health_observations']);
    expect(await check(a, f.database)).toBe('current');
  } finally {
    delete f.hooks.beforeStatement;
    await a.witness.dispose();
    f.close();
  }
});

test('the first native write keeps its existing submission order while accounting is sampled', async () => {
  const f = await fixture();
  const a = await arm(f.database);
  const intermediate = '2035-01-01T10:00:00.000Z';
  const final = '2035-01-01T11:00:00.000Z';
  try {
    await f.database.transaction(async tx => {
      const first = tx.execute(
        'UPDATE health_observations SET effective_at=? WHERE id=?',
        [intermediate, outside.id],
      );
      const observed = tx.execute(
        'SELECT effective_at FROM health_observations WHERE id=?',
        [outside.id],
      );
      const second = tx.execute(
        'UPDATE health_observations SET effective_at=? WHERE id=?',
        [final, outside.id],
      );
      const [, result] = await Promise.all([first, observed, second]);
      expect(result.rows).toEqual([{ effective_at: intermediate }]);
    });
    expect(
      (
        await f.database.execute(
          'SELECT effective_at FROM health_observations WHERE id=?',
          [outside.id],
        )
      ).rows,
    ).toEqual([{ effective_at: final }]);
    expect(await check(a, f.database)).toBe('current');
  } finally {
    await a.witness.dispose();
    f.close();
  }
});
