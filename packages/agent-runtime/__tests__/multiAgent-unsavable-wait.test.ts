import { leaveDuring, unsavableWaits } from './multiAgent-unsavable-wait-fixture';

const locations = [
  { recipient: 'device', remoteProcessing: false },
  { recipient: 'selected-account', remoteProcessing: true },
];
// Both locations run a model wait. Only that wait differs between them.
const waits = unsavableWaits.map((wait, row) => ({
  ...wait,
  ...locations[row % locations.length]!,
}));

describe('a decision that cannot be saved', () => {
  test.each(waits)(
    '$name ($recipient) is not repeated after the app is left',
    async (unsavable) => {
      const run = await leaveDuring(unsavable, unsavable);
      expect(run).toMatchObject({
        left: true,
        repeated: 0,
        sent: unsavable.calls.length,
        searches: 0,
        writes: unsavable.writes,
        checkpoints: unsavable.checkpoints,
      });
      expect(run.result.status).toBe('unavailable');
    },
  );

  test.each(waits)('$name ($recipient) stays open until the app is back', async (unsavable) => {
    const run = await leaveDuring(unsavable, unsavable, async (app) => {
      const left = await app.progress();
      expect(left).toMatchObject({ sent: unsavable.calls.length, asked: 1 });
      // An answer that arrives while the app is away starts nothing.
      app.decide();
      expect(await app.progress()).toEqual(left);
      app.comeBack(true);
    });
    // The one decision was enough, and the answer went on to its end.
    expect(run).toMatchObject({ asked: unsavable.nth, result: { status: unsavable.ends } });
    expect(run.checkpoints).toBeLessThan(20);
  });

  test.each(waits)(
    '$name ($recipient) ends once when the app cannot continue',
    async (unsavable) => {
      const run = await leaveDuring(unsavable, unsavable, async (app) => {
        await app.progress();
        app.comeBack(false);
      });
      expect(run).toMatchObject({
        repeated: 0,
        checkpoints: unsavable.checkpoints,
        result: { status: 'unavailable' },
      });
    },
  );
});
