import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { hasOutdatedToolPeriod } from '../outdatedToolPeriod';

test('only changed period contents count as outdated', async () => {
  const f = await healthContextFixture();
  try {
    await expect(
      hasOutdatedToolPeriod(f.database, f.saved.sources),
    ).resolves.toBe(false);
    await f.repository.put('health_observation', { ...f.inside, id: 'added' });
    await expect(
      hasOutdatedToolPeriod(f.database, f.saved.sources),
    ).resolves.toBe(true);
  } finally {
    f.close();
  }
});

test('an ordinary SQLite error is not an outdated saved period', async () => {
  const f = await healthContextFixture();
  try {
    // A failed underlying read is not a source-revision refusal.
    await f.database.execute('DROP TABLE health_observations');
    await expect(
      hasOutdatedToolPeriod(f.database, f.saved.sources),
    ).rejects.toThrow('no such table');
  } finally {
    f.close();
  }
});
