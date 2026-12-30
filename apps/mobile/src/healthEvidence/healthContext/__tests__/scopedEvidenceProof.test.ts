import {
  createScopedEvidenceReceipt,
  sameScopedEvidence,
  type ScopedEvidenceValue,
} from '../scopedEvidenceProof';
import {
  input,
  member,
  receipt,
} from '../testSupport/scopedEvidenceProofFixture';

test('a complete empty group is proof; group and member ordering is immaterial', () => {
  const first = receipt();
  const value = input();
  value.groups[0]!.members.reverse();
  value.groups.reverse();
  value.expectedGroups.reverse();
  const second = receipt({ ...value, epoch: 2 });
  expect(sameScopedEvidence(first, second)).toBe(true);
  expect(sameScopedEvidence(first, { kind: 'scoped_evidence' })).toBe(false);
  expect(JSON.stringify(first)).not.toContain('measurements');
  // A later caller cannot change what the original operation proved.
  value.facts[0] = 'changed';
  expect(sameScopedEvidence(first, second)).toBe(true);
});

test.each([
  'missing',
  'unknown-group',
  'duplicate-group',
  'duplicate-expected',
  'incomplete',
  'duplicate-member',
  'unknown-kind',
  'wrong-kind',
  'no-revision',
  'no-projection',
] as const)('cannot certify an incomplete or untyped group (%s)', mode => {
  const value = input();
  const group = value.groups[0]!;
  if (mode === 'missing') value.groups.pop();
  if (mode === 'unknown-group') group.key = 'other';
  if (mode === 'duplicate-group') value.groups[1]!.key = group.key;
  if (mode === 'duplicate-expected')
    value.expectedGroups[1]!.key = value.expectedGroups[0]!.key;
  if (mode === 'incomplete') (group as { complete: boolean }).complete = false;
  if (mode === 'duplicate-member') group.members.push(group.members[0]!);
  if (mode === 'unknown-kind')
    group.members[0] = {
      ...member('a'),
      kind: 'unknown' as 'health_observation',
    };
  if (mode === 'wrong-kind')
    value.expectedGroups[0] = { key: 'measurements', kinds: ['dose_event'] };
  if (mode === 'no-revision') group.members[0] = member('a', '');
  if (mode === 'no-projection')
    group.members[0] = {
      ...member('a'),
      projection: [] as unknown as ReturnType<typeof member>['projection'],
    };
  expect(createScopedEvidenceReceipt(value)).toBeUndefined();
});

test.each(
  [
    undefined,
    NaN,
    Infinity,
    new Map([['a', 1]]),
    new Set(['a']),
    { id: 'a' },
    Array(1),
  ].map(field => [field] as const),
)('rejects unsupported or missing canonical fields (%p)', field => {
  expect(
    createScopedEvidenceReceipt({
      ...input(),
      facts: [field as ScopedEvidenceValue],
    }),
  ).toBeUndefined();
});

test.each([
  'member',
  'revision',
  'projection',
  'selector',
  'facts',
  'coverage',
  'owner',
] as const)('a fresh receipt must retain every exact component (%s)', mode => {
  const value = input();
  if (mode === 'member') value.groups[0]!.members[0] = member('new-id');
  if (mode === 'revision') value.groups[0]!.members[0] = member('a', 'r3');
  if (mode === 'projection') {
    // The projected aggregate has the same numeric mean, but both members changed.
    value.groups[0]!.members[0] = member('a', 'r1', 73);
    value.groups[0]!.members[1] = member('b', 'r2', 79);
  }
  if (mode === 'selector') value.selector[1] = 'different-period';
  if (mode === 'facts') value.facts[1] = 77;
  if (mode === 'coverage') value.coverage[1] = 'unknown';
  expect(
    sameScopedEvidence(
      receipt(),
      receipt({
        ...value,
        epoch: 2,
        ...(mode === 'owner' ? { owner: {} } : {}),
      }),
    ),
  ).toBe(false);
});
