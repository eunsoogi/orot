import type { SqlExecutor } from '@orot/storage';
import {
  fixture,
  rules,
} from '../../../storage/testSupport/scopedMutationWitnessFixture';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from '../../../storage/protectedReadEpoch';
import {
  admitScopedEvidenceWitness,
  type OwnedScopedEvidenceWitness,
} from '../scopedEvidenceWitnessAdmission';
import {
  createScopedEvidenceReceipt,
  proveScopedEvidenceCurrent,
} from '../scopedEvidenceProof';

const signal = () => new AbortController();
async function take(
  tx: SqlExecutor,
  owner: object,
  epoch: number,
  witness?: OwnedScopedEvidenceWitness,
) {
  const { rows } = await tx.execute(
    "SELECT id,payload_json FROM health_observations WHERE id='synthetic-inside'",
  );
  if (
    rows.length !== 1 ||
    typeof rows[0]?.id !== 'string' ||
    typeof rows[0]?.payload_json !== 'string'
  )
    throw Error('Missing actual selected row.');
  const receipt = createScopedEvidenceReceipt({
    owner,
    epoch,
    selector: ['inside'],
    expectedGroups: [{ key: 'rows', kinds: ['health_observation'] }],
    groups: [
      {
        key: 'rows',
        complete: true,
        members: [
          {
            kind: 'health_observation',
            id: rows[0].id,
            revision: rows[0].payload_json,
            projection: [rows[0].payload_json],
          },
        ],
      },
    ],
    facts: ['inside'],
    coverage: ['exact'],
    ...(witness ? { mutationWitness: witness } : {}),
  });
  if (!receipt) throw Error('Missing actual receipt.');
  return { receipt, epoch, value: rows[0].id };
}
async function noScopeTables(tx: SqlExecutor) {
  expect(
    (
      await tx.execute(
        "SELECT name FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
      )
    ).rows,
  ).toEqual([]);
}

test.each([
  'positive',
  'cancel during arm',
  'owner replaced after real repeat',
  'unbound equal repeat',
  'partial setup rollback',
  'repeat read failure',
] as const)('shared native witness admission: %s', async mode => {
  const f = await fixture();
  const other =
    mode === 'owner replaced after real repeat' ? await fixture() : undefined;
  const controller = signal();
  try {
    const owner = protectedDatabaseOwnerIdentity(f.database)!;
    const epoch = settledRecordMutation(f.database)!;
    expect(owner).toBeDefined();
    expect(epoch).toBeDefined();
    let active = f.database;
    let prior: Awaited<ReturnType<typeof take>> | undefined;
    await f.database.transaction(async tx => {
      prior = await take(tx, owner, epoch);
    });
    let actualReads = 0;
    let ruleReads = 0;
    if (mode === 'cancel during arm')
      f.hooks.beforeStatement = sql => {
        if (sql.includes('CREATE TEMP TABLE IF NOT EXISTS orot_scope_'))
          controller.abort();
      };
    const result = await admitScopedEvidenceWitness({
      database: f.database,
      owner,
      epoch,
      priorReceipt: prior!.receipt,
      rules:
        mode === 'positive'
          ? async tx => {
              ruleReads++;
              expect(
                (await tx.execute('SELECT id FROM health_observations')).rows,
              ).toHaveLength(2);
              return rules();
            }
          : mode === 'partial setup rollback'
            ? [
                ...rules(),
                { table: 'nonexistent_canonical_table', kind: 'irrelevant' },
              ]
            : rules(),
      signal: controller.signal,
      isCurrent: () => active === f.database,
      protectedDataAvailable: async () => true,
      async readInTransaction(tx, witness) {
        actualReads++;
        if (mode === 'repeat read failure')
          throw Error('Actual authoritative read fault.');
        const repeated = await take(
          tx,
          owner,
          epoch,
          mode === 'unbound equal repeat' ? undefined : witness,
        );
        if (other) active = other.database;
        return repeated;
      },
    });
    f.hooks.beforeStatement = undefined;
    if (mode === 'positive') {
      expect(result.status).toBe('ready');
      if (result.status !== 'ready')
        throw Error('Expected actual owned witness.');
      expect(actualReads).toBe(1);
      expect(ruleReads).toBe(1);
      let fresh = 0;
      const status = await proveScopedEvidenceCurrent({
        receipt: result.repeat.receipt,
        signal: controller.signal,
        isCurrent: () => true,
        owner: () => protectedDatabaseOwnerIdentity(f.database),
        settledEpoch: () => settledRecordMutation(f.database),
        protectedDataAvailable: async () => true,
        requireFreshRead: true,
        async read() {
          fresh++;
          let receipt: Awaited<ReturnType<typeof take>> | undefined;
          await f.database.transaction(async tx => {
            receipt = await take(tx, owner, epoch, result.witness);
          });
          return receipt?.receipt;
        },
      });
      expect(status).toBe('current');
      expect(fresh).toBe(1);
      await result.witness.dispose();
    } else {
      expect(result.status).toBe(
        mode === 'partial setup rollback'
          ? 'strict'
          : mode === 'cancel during arm' ||
              mode === 'owner replaced after real repeat'
            ? 'cancelled'
            : 'unavailable',
      );
      expect(actualReads).toBe(
        mode === 'partial setup rollback' || mode === 'cancel during arm'
          ? 0
          : 1,
      );
    }
    await noScopeTables(f.database);
    expect(settledRecordMutation(f.database)).toBe(epoch);
  } finally {
    f.close();
    other?.close();
  }
});
