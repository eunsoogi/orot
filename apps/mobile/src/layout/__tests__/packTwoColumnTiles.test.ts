import { packTwoColumnTiles } from '../packTwoColumnTiles';

test('fills the earliest open column and keeps reading order by position', () => {
  const { positions, height } = packTwoColumnTiles(
    [420, 100, 140, 90, 300],
    320,
    14,
    16,
  );
  expect(positions).toEqual([
    { x: 0, y: 0 },
    { x: 334, y: 0 },
    { x: 334, y: 116 },
    { x: 334, y: 272 },
    { x: 334, y: 378 },
  ]);
  expect(height).toBe(678);
  // VoiceOver reads by position, so a later tile must never start above.
  expect(
    [...positions].sort((left, right) => left.y - right.y || left.x - right.x),
  ).toEqual(positions);
});

test('starts the leading column first on a tie and encloses zero or one tile', () => {
  expect(packTwoColumnTiles([80, 80, 80], 100, 10, 10).positions[2]).toEqual({
    x: 0,
    y: 90,
  });
  expect(packTwoColumnTiles([80], 100, 10, 10).height).toBe(80);
  expect(packTwoColumnTiles([], 100, 10, 10).height).toBe(0);
});
