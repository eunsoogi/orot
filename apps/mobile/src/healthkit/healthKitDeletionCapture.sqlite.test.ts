import { visitHealthFixture } from '../agent/visitQuestions/testing/healthContextFixture';
import { citationsUseDeletion } from '../ragConversation/conversationHealthDeletion';
import { commitHealthKitChanges } from './commitHealthKitChanges';

/** A reused record ID must not inherit what an earlier deletion of the same
 * ID captured: when the new row cannot be read, its deletion counts. */
test('a deletion whose row cannot be read is not judged by an earlier row with the same ID', async () => {
  const f = await visitHealthFixture();
  try {
    const id = 'synthetic-reused';
    const remove = (readable: boolean) =>
      commitHealthKitChanges(
        {
          transaction: operation =>
            f.records.transaction((writer, sql) =>
              operation(
                readable
                  ? writer
                  : {
                      ...writer,
                      get: async () => {
                        throw new Error('Synthetic unreadable row');
                      },
                    },
                sql,
              ),
            ),
        },
        async writer => Number(await writer.delete('health_observation', id)),
      );
    await f.records.put('health_observation', {
      ...f.observation,
      id,
      effectiveAt: '2012-01-01T00:00:00Z',
    });
    expect(await remove(true)).toBe(1);
    expect(citationsUseDeletion([f.item], new Set([id]))).toBe(false);
    await f.records.put('health_observation', { ...f.observation, id });
    expect(await remove(false)).toBe(1);
    expect(citationsUseDeletion([f.item], new Set([id]))).toBe(true);
  } finally {
    f.close();
  }
});
