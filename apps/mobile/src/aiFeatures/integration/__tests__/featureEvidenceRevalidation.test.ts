import type { EvidenceReference } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { bindFeatureEvidenceRevalidation } from '../featureServiceExecution';
import { overviewHeartRateComparisonView } from '../overviewStepChangeFact';
import { createTypedHeartRateDispatch } from '../typedHeartRateReusePolicy';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../../storage/protectedReadEpoch';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';

const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source',
  sourceRevision: 'source-1',
  evidenceId: 'synthetic-evidence',
  evidenceRevision: 'evidence-1',
  locator: null,
  effectiveTime: null,
  reviewState: 'unknown',
};

function source(
  registry: LocalEvidenceReferenceRegistry,
  locator = reference.locator,
) {
  let current = true;
  const validate = jest.fn(async () => current);
  const item = registry.add({
    reference: { ...reference, locator },
    content: 'Synthetic evidence',
    validate,
    async readSource() {
      throw new Error('Revalidation should not open the source UI.');
    },
  });
  return {
    item,
    validate,
    revise: () => {
      current = false;
    },
  };
}

test('requires the original registry, exact revision and fresh local proof', async () => {
  const registry = new LocalEvidenceReferenceRegistry();
  const local = source(registry);
  const revalidate = bindFeatureEvidenceRevalidation({ registry });
  const signal = new AbortController().signal;
  await expect(revalidate([local.item], signal)).resolves.toBe(true);
  await expect(
    revalidate([{ ...local.item, sourceRevision: 'changed' }], signal),
  ).resolves.toBe(false);
  const foreign = bindFeatureEvidenceRevalidation({
    registry: new LocalEvidenceReferenceRegistry(),
  });
  await expect(foreign([local.item], signal)).resolves.toBe(false);
  local.revise();
  await expect(revalidate([local.item], signal)).resolves.toBe(false);
});

test('external evidence needs the turn-owned source validator before local proof', async () => {
  const registry = new LocalEvidenceReferenceRegistry();
  const local = source(registry);
  const remote: EvidenceReference = {
    ...reference,
    sourceKind: 'external_medical',
  };
  const validates = jest.fn(
    (candidate: EvidenceReference) => candidate === remote,
  );
  const signal = new AbortController().signal;
  const revalidate = bindFeatureEvidenceRevalidation({
    registry,
    external: { validates },
  });
  await expect(revalidate([local.item, { ...remote }], signal)).resolves.toBe(
    false,
  );
  expect(local.validate).not.toHaveBeenCalled();
  await expect(revalidate([local.item, remote], signal)).resolves.toBe(true);
  await expect(
    bindFeatureEvidenceRevalidation({ registry })([remote], signal),
  ).resolves.toBe(false);
});

test('typed evidence needs the current turn grant before and after registry validation', async () => {
  const registry = new LocalEvidenceReferenceRegistry();
  const local = source(registry, { kind: overviewHeartRateComparisonView });
  const signal = new AbortController().signal;
  const dispatch = createTypedHeartRateDispatch();
  const revalidate = bindFeatureEvidenceRevalidation({
    registry,
    typedHeartRateDispatch: dispatch,
  });
  await expect(revalidate([local.item], signal)).resolves.toBe(false);
  expect(local.validate).not.toHaveBeenCalled();

  let active = true;
  dispatch.bind(
    local.item,
    () => active,
    async () => true,
    {
      acquire: () => ({ current: () => true, dispose() {} }),
      reprove: async () => true,
    },
  );
  await expect(revalidate([local.item], signal)).resolves.toBe(true);
  local.validate.mockImplementationOnce(async () => {
    active = false;
    return true;
  });
  await expect(revalidate([local.item], signal)).resolves.toBe(false);
});

test('a committed canonical write during the last recipient check retires a previously proved citation', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  try {
    const database = guardedNativeDatabase(fixture.database);
    await database.execute('CREATE TABLE result_revision (value INTEGER)');
    await database.execute('INSERT INTO result_revision (value) VALUES (1)');
    const registry = new LocalEvidenceReferenceRegistry();
    const local = source(registry, { kind: overviewHeartRateComparisonView });
    local.validate.mockImplementation(async () => {
      const result = await database.execute(
        'SELECT value FROM result_revision',
      );
      return Number(result.rows[0]?.value) === 1;
    });
    const dispatch = createTypedHeartRateDispatch();
    const recheck = jest.fn(async () => true);
    dispatch.bind(local.item, () => true, recheck, {
      acquire: () => acquireIndependentReadEpoch(database),
      reprove: async () => true,
    });
    const revalidate = bindFeatureEvidenceRevalidation({
      registry,
      typedHeartRateDispatch: dispatch,
    });
    const signal = new AbortController().signal;
    await expect(revalidate([local.item], signal)).resolves.toBe(true);
    recheck
      .mockImplementationOnce(async () => true)
      .mockImplementationOnce(async () => {
        await database.execute('UPDATE result_revision SET value = 2');
        return true;
      });
    await expect(revalidate([local.item], signal)).resolves.toBe(false);
    expect(local.validate).toHaveBeenCalledTimes(2);
  } finally {
    fixture.close();
  }
});
