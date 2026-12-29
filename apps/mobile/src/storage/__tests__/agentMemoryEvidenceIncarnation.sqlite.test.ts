import { canonicalFixture } from '../testSupport/scopedDerivedCounterFixture';
import { memoryRecord } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { confirmAgentMemoryEvidenceIncarnation } from '../agentMemoryEvidenceIncarnation';

test.each([false, true])(
  'the actual model memory reader owns a row incarnation, not the unrelated global record epoch (linked=%s)',
  async linked => {
    const f = await canonicalFixture();
    try {
      const storage = new SqlCipherAgentMemoryStorage(f.database);
      const seedRecord = memoryRecord(2);
      const initial = linked
        ? seedRecord
        : {
            ...seedRecord,
            meta: {
              ...seedRecord.meta,
              provenance: { reviewState: 'user_confirmed', sourceIds: [] },
            },
          };
      const unrelated = memoryRecord(3);
      await storage.append(initial);
      const [selected] = await storage.load(true);
      const signal = new AbortController();
      expect(selected?.id).toBe(initial.id);
      expect(
        await confirmAgentMemoryEvidenceIncarnation(selected!, signal.signal),
      ).toBe(true);
      await storage.append(unrelated);
      expect(
        await confirmAgentMemoryEvidenceIncarnation(selected!, signal.signal),
      ).toBe(true);
      await storage.append({
        ...initial,
        text: 'Synthetic changed memory text.',
      });
      await storage.append(initial);
      expect(
        (await storage.listRecords()).find(record => record.id === initial.id),
      ).toEqual(initial);
      expect(
        await confirmAgentMemoryEvidenceIncarnation(selected!, signal.signal),
      ).toBe(false);
      const fresh = (await storage.load(true)).find(
        record => record.id === initial.id,
      )!;
      expect(
        await confirmAgentMemoryEvidenceIncarnation(fresh, signal.signal),
      ).toBe(true);
      signal.abort();
      expect(
        await confirmAgentMemoryEvidenceIncarnation(fresh, signal.signal),
      ).toBe(false);
    } finally {
      f.close();
    }
  },
);

test('a decoded ID from another physical memory row cannot borrow its incarnation stamp', async () => {
  const f = await canonicalFixture();
  try {
    const storage = new SqlCipherAgentMemoryStorage(f.database);
    const initial = memoryRecord(2);
    await storage.append(initial);
    const { rows } = await f.database.execute(
      'SELECT record_json FROM agent_memory_records WHERE id=?',
      [initial.id],
    );
    const serialized = JSON.stringify({
      ...JSON.parse(String(rows[0]?.record_json)),
      text: 'Synthetic mismatched physical row.',
    });
    await f.database.execute(
      'INSERT INTO agent_memory_records (id,record_json) VALUES (?,?)',
      ['other-physical-row', serialized],
    );
    const loaded = await storage.load(true);
    const valid = loaded.find(record => record.text === initial.text)!;
    const differentPhysical = loaded.find(
      record => record.text === 'Synthetic mismatched physical row.',
    )!;
    expect(valid.id).toBe(differentPhysical.id);
    const signal = new AbortController().signal;
    expect(await confirmAgentMemoryEvidenceIncarnation(valid, signal)).toBe(
      true,
    );
    await storage.append(memoryRecord(3));
    expect(await confirmAgentMemoryEvidenceIncarnation(valid, signal)).toBe(
      true,
    );
    expect(
      await confirmAgentMemoryEvidenceIncarnation(differentPhysical, signal),
    ).toBe(false);
  } finally {
    f.close();
  }
});
