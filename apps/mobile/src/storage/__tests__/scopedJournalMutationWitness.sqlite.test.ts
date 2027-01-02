import {
  canonicalFixture,
  rules,
} from '../testSupport/scopedDerivedCounterFixture';
import {
  arm,
  check,
  outside,
  observation,
} from '../testSupport/scopedMutationWitnessFixture';
import { createScopedRecordMutationWitness } from '../scopedRecordMutationWitness';
import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { createConversationOperationJournal } from '../conversationOperationJournal';

test.each([
  'outside edit',
  'outside delete',
  'raw increment',
  'raw ABA',
  'raw unchanged',
] as const)('exact journal scalar event accounting: %s', async mode => {
  const f = await canonicalFixture();
  try {
    const { database } = f;
    const before = (
      await database.execute(
        'SELECT value FROM conversation_journal_epoch WHERE id=1',
      )
    ).rows[0]?.value;
    const a = await arm(database, rules);
    if (mode === 'outside edit')
      await f.repository.put(
        'health_observation',
        observation(outside.id, outside.effectiveAt, 90),
      );
    if (mode === 'outside delete')
      expect(await f.repository.delete('health_observation', outside.id)).toBe(
        true,
      );
    if (mode === 'raw increment' || mode === 'raw ABA')
      await database.execute(
        'UPDATE conversation_journal_epoch SET value=value+1 WHERE id=1',
      );
    if (mode === 'raw ABA')
      await database.execute(
        'UPDATE conversation_journal_epoch SET value=value-1 WHERE id=1',
      );
    if (mode === 'raw unchanged')
      await database.execute(
        'UPDATE conversation_journal_epoch SET value=value WHERE id=1',
      );
    const after = (
      await database.execute(
        'SELECT value FROM conversation_journal_epoch WHERE id=1',
      )
    ).rows[0]?.value;
    if (mode.startsWith('outside')) expect(after).toBe(Number(before) + 1);
    if (mode === 'raw ABA' || mode === 'raw unchanged')
      expect(after).toBe(before);
    expect(await check(a, database)).toBe(
      mode.startsWith('outside') ? 'current' : 'unavailable',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('actual retained private workflow invalidation is not a scalar-only outside proof', async () => {
  const f = await canonicalFixture();
  try {
    await conversationWorkflowContinuationFixture(f);
    const owner = {
      requestId: 'request',
      sessionId: 'session',
      sessionVersion: 0,
      operationRunId: 'run',
    };
    const journal = await createConversationOperationJournal(
      f.database,
      owner,
      async () => true,
    );
    const operation = {
      operationId: 'synthetic-operation',
      input: 'synthetic-fixture-only',
      evidenceReferences: [],
    };
    expect(await journal.loadOrCreate(operation)).toEqual({
      status: 'ready',
      revision: 0,
    });
    const a = await arm(f.database, rules);
    await f.repository.put(
      'health_observation',
      observation(outside.id, outside.effectiveAt, 90),
    );
    expect(
      (
        await f.database.execute(
          'SELECT status,input,refs,result,claim FROM conversation_operation_journal WHERE request_id=?',
          ['request'],
        )
      ).rows,
    ).toEqual([
      {
        status: 'invalidated',
        input: null,
        refs: null,
        result: null,
        claim: null,
      },
    ]);
    // Scope declared the canonical scalar epoch, not private recovery rows.
    expect(await check(a, f.database)).toBe('unavailable');
    expect(await journal.loadOrCreate(operation)).toEqual({
      status: 'invalidated',
    });
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test.each([
  'irrelevant declaration',
  'changed canonical trigger',
  'extra epoch trigger',
] as const)('journal scalar unknown proof: %s', async mode => {
  const f = await canonicalFixture();
  try {
    const { database } = f;
    if (mode === 'changed canonical trigger') {
      await database.execute(
        'DROP TRIGGER journal_source_health_observations_UPDATE',
      );
      await database.execute(
        'CREATE TRIGGER journal_source_health_observations_UPDATE AFTER UPDATE ON health_observations BEGIN SELECT 1; END',
      );
    }
    if (mode === 'extra epoch trigger')
      await database.execute(
        'CREATE TRIGGER synthetic_journal_counter AFTER INSERT ON health_observations BEGIN UPDATE conversation_journal_epoch SET value=value+1; END',
      );
    await database.transaction(async tx => {
      expect(
        await createScopedRecordMutationWitness(
          database,
          tx,
          mode === 'irrelevant declaration'
            ? [{ table: 'conversation_journal_epoch', kind: 'irrelevant' }]
            : rules,
          () => true,
        ),
      ).toBeUndefined();
    });
    expect(
      (
        await database.execute(
          "SELECT name FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
        )
      ).rows,
    ).toEqual([]);
  } finally {
    f.close();
  }
});
