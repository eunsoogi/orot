import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  pagedTimeline,
  seedCollidingTimeline,
  wholeSessionTimeline,
} from '../testSupport/timelineOracleFixture';

// Every page of the bounded read equals the whole-session statement, while the
// same message is dated differently by its answer, tools and request.
test('bounded timeline pages equal the whole-session order for colliding ids and times', async () => {
  await withMigratedDatabase(async ({ database }) => {
    let entries = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const sessionId = `mixed-${seed}`;
      const storage = await seedCollidingTimeline(database, sessionId, seed);
      for (const displayOnly of [false, true]) {
        const expected = await wholeSessionTimeline(
          database,
          sessionId,
          displayOnly,
        );
        entries += expected.length;
        for (const limit of [1, 3, 10])
          expect({
            seed,
            displayOnly,
            limit,
            items: await pagedTimeline(storage, sessionId, displayOnly, limit),
          }).toEqual({ seed, displayOnly, limit, items: expected });
      }
    }
    expect(entries).toBeGreaterThan(1000);
  });
});
