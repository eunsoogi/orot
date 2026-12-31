import { createAgentMemory } from '../src/service';
import { embedder, PersistentMemoryStorage, preference } from './testFixtures';

/** Lists its rows, as the app's storage does. */
class ListedMemoryStorage extends PersistentMemoryStorage {
  async listStoredIds() {
    return (await this.listRecords()).map((record) => record.id);
  }
}

describe('a row that is changed past an open engine', () => {
  it('is recalled once it is back', async () => {
    const storage = new ListedMemoryStorage();
    const memory = await createAgentMemory({ embedder, storage });
    const id = await memory.remember(preference);
    const [record] = await storage.listRecords();
    await storage.tombstone(id);
    await expect(memory.recall(preference.text)).resolves.toEqual([]);
    await storage.append({ ...record!, id: 'restored' });
    await expect(memory.recall(preference.text)).resolves.toMatchObject([{ id: 'restored' }]);
    await memory.close();
  });

  it('is no longer recalled and takes no place in a limited result', async () => {
    const storage = new ListedMemoryStorage();
    const memory = await createAgentMemory({ embedder, storage });
    const deleted = await memory.remember(preference);
    const kept = await memory.remember({
      ...preference,
      memoryKey: 'preference:kept',
      text: `${preference.text} 다른 기억이다.`,
    });
    const search = () => memory.recall(preference.text, { limit: 1, minSimilarity: 0 });
    await expect(search()).resolves.toMatchObject([{ id: deleted }]);

    await storage.tombstone(deleted);
    await expect(search()).resolves.toMatchObject([{ id: kept }]);
    await storage.tombstone(kept);
    await expect(search()).resolves.toEqual([]);

    // The engine stays usable.
    const again = await memory.remember(preference);
    await expect(search()).resolves.toMatchObject([{ id: again }]);
    await memory.close();
  });

  it('is not returned when it goes while the search is running', async () => {
    const storage = new ListedMemoryStorage();
    let whileSearching: (() => Promise<void>) | undefined;
    const memory = await createAgentMemory({
      embedder: {
        ...embedder,
        embed: async (texts: string[]) => {
          await whileSearching?.();
          return embedder.embed(texts);
        },
      },
      storage,
    });
    const id = await memory.remember(preference);
    whileSearching = () => storage.tombstone(id);
    await expect(memory.recall(preference.text)).resolves.toEqual([]);
    await memory.close();
  });
});
