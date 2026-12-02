import type { EvidenceReference } from '@orot/agent-runtime';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

test.each([
  'sourceId',
  'evidenceId',
  'sourceRevision',
  'evidenceRevision',
] as const)(
  'rejects a resolved Overview receipt with a different %s before revalidation',
  async field => {
    const revision = 'sha256:' + 'a'.repeat(64);
    const id = 'overview-heart-rate:' + revision;
    const original: EvidenceReference = {
      sourceKind: 'personal_record',
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
      locator: {
        kind: 'overview_heart_rate',
        version: 1,
        asOf: '2026-10-02T06:59:00.000Z',
        revision,
      },
      unit: 'count/min',
      effectiveTime: null,
      reviewState: 'unknown',
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const alias = registry.add({
      reference: original,
      content: 'Synthetic Overview heart rate receipt',
      validate: async () => true,
      readSource: async () => ({ status: 'changed' }),
    });
    const signal = new AbortController().signal;
    const revalidate = jest.fn(async () => true);
    const resolve = registry.resolve.bind(registry);
    const changedRevision = 'sha256:' + 'b'.repeat(64);
    expect(alias.evidenceId).not.toBe(original.evidenceId);
    await expect(
      revalidateWithLocalDeletionGuard([alias], signal, revalidate, resolve),
    ).resolves.toBe(true);
    expect(revalidate).toHaveBeenCalledWith([alias], signal);
    revalidate.mockClear();

    // Hold the alias and locator fixed and mutate exactly one resolved field.
    const mismatch = jest.fn((reference: EvidenceReference) => ({
      ...resolve(reference)!,
      [field]: field.endsWith('Id')
        ? 'overview-heart-rate:' + changedRevision
        : changedRevision,
    }));
    await expect(
      revalidateWithLocalDeletionGuard([alias], signal, revalidate, mismatch),
    ).resolves.toBe(false);
    expect(mismatch).toHaveBeenCalledWith(alias);
    expect(revalidate).not.toHaveBeenCalled();
  },
);
