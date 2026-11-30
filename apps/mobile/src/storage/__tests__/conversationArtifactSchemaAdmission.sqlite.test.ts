import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

test('shares one successful schema transaction only for the exact owner', async () => {
  const fixture = await healthContextFixture();
  const first = {
    execute: fixture.database.execute,
    transaction: jest.fn(fixture.database.transaction),
  };
  const second = {
    execute: fixture.database.execute,
    transaction: jest.fn(fixture.database.transaction),
  };
  let current = true;
  try {
    const wrap = () => createConversationArtifactStorage(first, () => current);
    first.transaction.mockRejectedValueOnce(
      new Error('Synthetic failed setup'),
    );
    await expect(wrap().currentGeneration()).rejects.toThrow('failed setup');
    const baseline = first.transaction.mock.calls.length;
    const values = await Promise.all([
      wrap().currentGeneration(),
      wrap().currentGeneration(),
    ]);
    expect(values[0]).toBe(values[1]);
    await wrap().currentGeneration();
    expect(first.transaction.mock.calls.length - baseline).toBe(1);
    current = false;
    await expect(wrap().currentGeneration()).rejects.toThrow('owner retired');
    await expect(
      createConversationArtifactStorage(second).currentGeneration(),
    ).resolves.toBe(values[0]);
    expect(second.transaction).toHaveBeenCalledTimes(1);
  } finally {
    fixture.close();
  }
});
