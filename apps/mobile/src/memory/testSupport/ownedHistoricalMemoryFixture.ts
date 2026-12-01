import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { historicalMemoryFixture } from './historicalMemoryFixture';

/** Assign current ownership only to the SQLite handle reopened by this scenario. */
export async function openOwnedHistoricalMemoryFixture(laterReview?: boolean) {
  const fixture = await historicalMemoryFixture(laterReview);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(database => database === fixture.guarded);
  return fixture;
}
