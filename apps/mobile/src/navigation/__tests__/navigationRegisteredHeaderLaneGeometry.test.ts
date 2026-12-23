import {
  fitRegisteredHeaderActionRow,
  includePinnedHeadingGutter,
} from '../navigationRegisteredHeaderLane';

const lane = { x: 12, y: 59, width: 390, height: 675 };
const band = { x: 0, y: 0, width: 390, height: 90 };
const title = { x: 20, y: 24, width: 140, height: 42 };
const defaultInput = {
  lane,
  receipt: { band, title },
  obstacles: [],
  count: 2,
  target: 44,
  gap: 8,
  gutter: 20,
  gearClearance: 0,
  rtl: false,
};

test('normal compact and Gear routes use only whole right-side targets inside their heading', () => {
  expect(fitRegisteredHeaderActionRow(defaultInput)).toEqual({
    start: 274,
    top: 23,
    width: 96,
  });
  expect(
    fitRegisteredHeaderActionRow({ ...defaultInput, gearClearance: 52 }),
  ).toEqual({
    start: 222,
    top: 23,
    width: 96,
  });
});

test('active native regions are compared in window coordinates, not after fake scroll padding', () => {
  const island = { x: 342, y: 59, width: 48, height: 69 };
  expect(
    fitRegisteredHeaderActionRow({ ...defaultInput, obstacles: [island] }),
  ).toMatchObject({
    start: 226,
  });
  const keyboard = { x: 0, y: 118, width: 500, height: 700 };
  expect(
    fitRegisteredHeaderActionRow({ ...defaultInput, obstacles: [keyboard] }),
  ).toBeUndefined();
  expect(
    fitRegisteredHeaderActionRow({
      ...defaultInput,
      receipt: includePinnedHeadingGutter(band, title, 44, 0),
      obstacles: [keyboard],
    }),
  ).toEqual({ start: 274, top: 15, width: 96 });
  expect(
    fitRegisteredHeaderActionRow({
      ...defaultInput,
      obstacles: [{ ...keyboard, y: 102 }],
    }),
  ).toBeUndefined();
});

test('no fit preserves the parent fallback instead of compressing or drawing over the title', () => {
  expect(
    fitRegisteredHeaderActionRow({
      ...defaultInput,
      receipt: { band, title: { ...title, width: 350 } },
    }),
  ).toBeUndefined();
  expect(
    fitRegisteredHeaderActionRow({
      ...defaultInput,
      receipt: { band: { ...band, height: 41 }, title },
    }),
  ).toBeUndefined();
  expect(
    fitRegisteredHeaderActionRow({ ...defaultInput, count: 0 }),
  ).toBeUndefined();
  expect(
    fitRegisteredHeaderActionRow({
      ...defaultInput,
      receipt: { band: { ...band, y: Number.NaN }, title },
    }),
  ).toBeUndefined();
});

test('physical native obstruction and title are mirrored only into logical control coordinates', () => {
  expect(
    fitRegisteredHeaderActionRow({
      ...defaultInput,
      rtl: true,
      receipt: { band, title: { ...title, x: 230 } },
    }),
  ).toEqual({ start: 274, top: 23, width: 96 });
});

test('a pinned title lends only proven spare height and keeps its absolute text coordinates', () => {
  const pinnedBand = { x: 20, y: 24, width: 350, height: 42 };
  const pinnedTitle = { x: 0, y: 0, width: 120, height: 42 };
  expect(includePinnedHeadingGutter(pinnedBand, pinnedTitle, 44, 24)).toEqual({
    band: { ...pinnedBand, y: 22, height: 44 },
    title: { ...pinnedTitle, y: 2 },
    viewportPinned: true,
  });
  expect(includePinnedHeadingGutter(pinnedBand, pinnedTitle, 44, 1)).toEqual({
    band: { ...pinnedBand, y: 23, height: 43 },
    title: { ...pinnedTitle, y: 1 },
    viewportPinned: true,
  });
  const unpadded = { ...pinnedBand, y: 0 };
  expect(includePinnedHeadingGutter(unpadded, pinnedTitle, 44, 24)).toEqual({
    band: unpadded,
    title: pinnedTitle,
    viewportPinned: true,
  });
  expect(
    includePinnedHeadingGutter(pinnedBand, pinnedTitle, 44, Number.NaN),
  ).toEqual({
    band: pinnedBand,
    title: pinnedTitle,
  });
});
