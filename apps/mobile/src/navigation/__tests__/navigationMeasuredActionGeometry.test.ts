import {
  fitMeasuredActionRow,
  measuredRailActionPages,
  measuredRailClip,
} from '../navigationMeasuredActionGeometry';

test.each([
  [326, 222],
  [302, 198],
])(
  'fits two full targets with the actual Gear at x=%i and no body displacement',
  (gearX, x) => {
    const band = { x: 20, y: 59, width: 350, height: 44 };
    expect(
      fitMeasuredActionRow({
        band,
        occupied: [{ x: gearX, y: 59, width: 44, height: 44 }],
        count: 2,
        target: 44,
        gap: 8,
        rtl: false,
        preferredTop: 59,
      }),
    ).toEqual({ x, y: 59, width: 96, height: 44 });
  },
);

test('does not fabricate room when the entire natural band is a photo gesture area', () => {
  const band = { x: 20, y: 59, width: 350, height: 94 };
  expect(
    fitMeasuredActionRow({
      band,
      occupied: [band],
      count: 1,
      target: 44,
      gap: 8,
      rtl: false,
      preferredTop: 59,
    }),
  ).toBeUndefined();
});

test.each([
  [44, [['back'], ['add'], ['delete'], ['tab']]],
  [47, [['back'], ['add'], ['delete'], ['tab']]],
  [48, [['back'], ['add'], ['delete'], ['tab']]],
  [51, [['back'], ['add'], ['delete'], ['tab']]],
  [52, [['back'], ['add'], ['delete'], ['tab']]],
  [108, [['back', 'add'], ['delete'], ['tab']]],
  [42, []],
  [43.999, []],
])(
  'keeps a direct ordered run at %i measured points with every direct control at a practical touch size',
  (height, pages) => {
    expect(
      measuredRailActionPages(
        [
          { id: 'back' },
          { id: 'add' },
          { id: 'delete' },
          { id: 'tab', rootTab: true },
        ],
        height,
        12,
      ),
    ).toEqual(pages);
  },
);

test('clips on the existing side and excludes window obstacles rather than borrowing from the body', () => {
  const viewport = { x: 0, y: 0, width: 951, height: 669 };
  const axis = { x: 889, y: 140, width: 48, height: 390 };
  const occupied = [{ x: 867, y: 0, width: 84, height: 124 }];
  expect(
    measuredRailClip({ axis, viewport, occupied, top: 128, end: 176 }),
  ).toEqual({ x: 889, y: 128, width: 48, height: 48 });
  expect(
    measuredRailClip({ axis, viewport, occupied, top: 128, end: 170 }),
  ).toEqual({ x: 889, y: 128, width: 48, height: 42 });
  expect(
    measuredRailClip({
      axis,
      occupied,
      top: 128,
      end: 176,
      viewport: { ...viewport, width: 820 },
    }),
  ).toBeUndefined();
});
