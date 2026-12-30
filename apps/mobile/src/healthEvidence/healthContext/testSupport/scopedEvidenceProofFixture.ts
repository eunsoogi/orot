import { createScopedEvidenceReceipt } from '../scopedEvidenceProof';

export type Input = Parameters<typeof createScopedEvidenceReceipt>[0];
export const owner = {};
export const member = (id: string, revision = 'r1', amount = 72) => ({
  kind: 'health_observation' as const,
  id,
  revision,
  projection: [amount, id] as const,
});
export function input() {
  return {
    owner,
    epoch: 1,
    selector: ['measurements', 'fixed-period'],
    expectedGroups: [
      { key: 'measurements', kinds: ['health_observation'] as const },
      { key: 'dose-history', kinds: ['dose_event'] as const },
    ],
    groups: [
      {
        key: 'measurements',
        complete: true,
        members: [member('a'), member('b', 'r2', 80)],
      },
      { key: 'dose-history', complete: true, members: [] },
    ],
    facts: ['same aggregate', 76],
    coverage: ['same period', 'complete'],
  } satisfies Input;
}
export function receipt(value: Input = input()) {
  const result = createScopedEvidenceReceipt(value);
  if (!result) throw Error('Missing positive synthetic receipt.');
  return result;
}
