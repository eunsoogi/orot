import { Memory, type Embedder } from 'rememori';
import type { AgentMemoryStorageAdapter } from './types';

/** Rebuilds the in-memory index from the storage adapter's current visible records.
 * `indexed` always holds the IDs of the rows in that index: Rememori does not list
 * them, and a row deleted elsewhere can only be noticed by its ID. */
export function openMemoryEngine(
  embedder: Embedder,
  storage: AgentMemoryStorageAdapter,
  indexed: Set<string>,
): Promise<Memory> {
  return Memory.open(':memory:', {
    embedder,
    storage: {
      load: async () => {
        const records = await storage.load();
        indexed.clear();
        for (const record of records) indexed.add(record.id);
        return records;
      },
      append: (record) => {
        indexed.add(record.id);
        return storage.append(record);
      },
      tombstone: (id) => {
        indexed.delete(id);
        return storage.tombstone(id);
      },
      compact: (records) => storage.compact(records),
      close: () => storage.close(),
    },
    extractor: false,
    index: 'flat',
  });
}
