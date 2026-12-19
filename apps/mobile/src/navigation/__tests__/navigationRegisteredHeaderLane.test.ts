import {
  fitRegisteredHeaderActionRow,
  includePinnedHeadingGutter,
} from '../navigationRegisteredHeaderLane';

const lane = { x: 0, y: 59, width: 390, height: 720 };
const band = { x: 20, y: 24, width: 350, height: 80 };
const blocker = { x: 194, y: 89, width: 196, height: 30 };

function fit(
  options: {
    readonly rtl?: boolean;
    readonly height?: number;
    readonly titleWidth?: number;
    readonly count?: number;
    readonly pinned?: boolean;
    readonly blocked?: boolean;
  } = {},
) {
  const {
    rtl = false,
    height = band.height,
    titleWidth = 174,
    count = 1,
    pinned = true,
    blocked = true,
  } = options;
  const title = {
    x: rtl ? band.width - titleWidth : 0,
    y: 0,
    width: titleWidth,
    height,
  };
  const receipt = includePinnedHeadingGutter(
    { ...band, height },
    title,
    44,
    pinned ? 0 : undefined,
  );
  return fitRegisteredHeaderActionRow({
    lane,
    receipt,
    obstacles: blocked
      ? [
          rtl
            ? { ...blocker, x: lane.width - blocker.x - blocker.width }
            : blocker,
        ]
      : [],
    count,
    target: 44,
    gap: 8,
    gutter: 20,
    gearClearance: 0,
    rtl,
  });
}

test.each([false, true])(
  'prefers the aligned row and only tries lower space for a pinned band (RTL: %s)',
  rtl => {
    expect(fit({ rtl, blocked: false })).toEqual({
      start: 326,
      top: 42,
      width: 44,
    });
    expect(fit({ rtl, pinned: false })).toBeUndefined();
    expect(fit({ rtl })).toEqual({ start: 326, top: 60, width: 44 });
    expect(fit({ rtl, height: 79 })).toBeUndefined();
  },
);

test.each([false, true])(
  'does not cross a wide title or shrink controls to fabricate a row (RTL: %s)',
  rtl => {
    expect(fit({ rtl, count: 3 })).toEqual({
      start: 222,
      top: 60,
      width: 148,
    });
    expect(fit({ rtl, count: 4 })).toBeUndefined();
    expect(fit({ rtl, titleWidth: 320 })).toBeUndefined();
    expect(fit({ rtl, height: 43, blocked: false })).toBeUndefined();
  },
);
