import type { EvidenceReference } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { bindFeatureEvidenceRevalidation } from '../featureServiceExecution';
import { overviewHeartRateComparisonView } from '../overviewStepChangeFact';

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

test('heart-rate evidence revalidates through the registry like any health read', async () => {
  const registry = new LocalEvidenceReferenceRegistry();
  const local = source(registry, { kind: overviewHeartRateComparisonView });
  const signal = new AbortController().signal;
  const revalidate = bindFeatureEvidenceRevalidation({ registry });
  await expect(revalidate([local.item], signal)).resolves.toBe(true);
  expect(local.validate).toHaveBeenCalledTimes(1);
  local.revise();
  await expect(revalidate([local.item], signal)).resolves.toBe(false);
});
