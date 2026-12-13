import { selectedReferenceRecheck } from '../selectedReferenceRecheck';

it('rejects a same-ID audio restore with no proof of uninterrupted ownership', () => {
  // Simulate the metadata boundary only. Normal same-database inserts of
  // deleted source IDs are blocked by source_records_reject_deleted_insert.
  const original = {
    kind: 'audio_recording' as const,
    owner: {},
    id: 'synthetic-audio',
    revision: 'r1',
  };
  const check = selectedReferenceRecheck(original);
  const catalog = new Map([[original.id, original]]);
  // The comparison never observes null. The owner cannot attest continuity.
  catalog.delete(original.id);
  catalog.set(original.id, { ...original });
  const restored = catalog.get(original.id);
  if (!restored) throw new Error('Missing synthetic replacement');
  expect(check(restored)).toBe(false);
});
