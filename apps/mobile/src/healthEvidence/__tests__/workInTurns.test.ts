import { recordsPerTurn, workInTurns } from '../workInTurns';

const items = Array.from({ length: 3 * recordsPerTurn }, (_, index) => index);

test('a long list gives the screen a turn between its steps', async () => {
  const handled: number[] = [];
  const seen: number[] = [];
  const turn = () => {
    seen.push(handled.length);
    if (handled.length < items.length) setTimeout(turn, 0);
  };
  setTimeout(turn, 0);
  await expect(
    workInTurns(
      items,
      () => true,
      item => {
        handled.push(item);
      },
    ),
  ).resolves.toBe(true);
  expect(handled).toEqual(items);
  expect(seen.slice(0, 2)).toEqual([recordsPerTurn, 2 * recordsPerTurn]);
});

test('the step size counts records, not items', async () => {
  let handled = 0;
  let owned = true;
  setTimeout(() => {
    owned = false;
  }, 0);
  const work = workInTurns(
    items,
    () => owned,
    () => {
      handled++;
    },
    () => recordsPerTurn / 2,
  );
  await expect(work).resolves.toBe(false);
  expect(handled).toBe(2);
});

test('a refused item stops the list, and a short list never waits', async () => {
  const handled: number[] = [];
  await expect(
    workInTurns(
      items,
      () => true,
      item => handled.push(item) < 3,
    ),
  ).resolves.toBe(false);
  expect(handled).toEqual([0, 1, 2]);
  const timer = jest.spyOn(globalThis, 'setTimeout');
  await workInTurns(
    items.slice(0, recordsPerTurn),
    () => true,
    () => {},
  );
  expect(timer).not.toHaveBeenCalled();
  timer.mockRestore();
});
