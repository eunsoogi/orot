import { sweepPositions } from '../testSupport/deletionPositions';

/** A flow of ten calls. Its text tells which calls only read. */
const flow = 'rrrrwrrrrr';
const last = flow.length + 1;

/** `reach` as `reachOf` finds it, when no read shows the deletion. */
const reach = (position: number) => {
  let end = position;
  while (flow[end - 1] === 'r') end += 1;
  return end;
};
const sweep = async (
  behaviour: (position: number) => string,
  { full = false, reaches = reach } = {},
) => {
  const ran: number[] = [];
  const swept = await sweepPositions(
    last,
    async position => {
      ran.push(position);
      return {
        position,
        reach: reaches(position),
        behaviour: behaviour(position),
      };
    },
    full,
  );
  return { ...swept, ran: ran.sort((one, other) => one - other) };
};

test('only what lies between two equal positions is skipped', async () => {
  const { ran, skipped, covered, unlike } = await sweep(() => 'alike');
  expect(ran).toEqual([1, 5, 6, 11]);
  expect([...skipped.keys()]).toEqual([2, 3, 4, 7, 8, 9, 10]);
  // Every position is covered, by itself or by the one before the reads.
  expect(covered.map(({ position }) => position)).toEqual([
    1, 1, 1, 1, 5, 6, 6, 6, 6, 6, 11,
  ]);
  expect(unlike).toEqual([]);
});

test('each position runs where another call follows than after its neighbour', async () => {
  const { ran, skipped } = await sweep(position =>
    position < 9 ? 'before' : 'after',
  );
  // 8 and 9 differ, so both run, and nothing is skipped between them.
  expect(ran).toEqual([1, 5, 6, 8, 9, 11]);
  expect([...skipped]).toEqual([
    [2, 1],
    [3, 1],
    [4, 1],
    [7, 6],
    [10, 9],
  ]);
});

test('a read that shows the deletion ends the stretch', async () => {
  // The seventh call returns something else after a deletion.
  const { ran, skipped } = await sweep(() => 'alike', {
    reaches: position =>
      position <= 7 ? Math.min(reach(position), 7) : reach(position),
  });
  expect(ran).toEqual([1, 5, 6, 7, 8, 11]);
  expect([...skipped.keys()]).toEqual([2, 3, 4, 9, 10]);
});

test('without equal reads every position runs', async () => {
  const { ran, skipped } = await sweep(() => 'alike', {
    reaches: position => position,
  });
  expect(ran).toHaveLength(last);
  expect(skipped.size).toBe(0);
});

test('the full sweep runs all and names what the shorter one skips wrongly', async () => {
  const alone = (position: number) => (position === 8 ? 'alone' : 'alike');
  const { ran, covered, unlike } = await sweep(alone, { full: true });
  expect(ran).toHaveLength(last);
  expect(covered.map(({ position }) => position)).toEqual(ran);
  expect(unlike).toEqual(['8 is unlike 6']);
  expect((await sweep(alone)).ran).not.toContain(8);
});
