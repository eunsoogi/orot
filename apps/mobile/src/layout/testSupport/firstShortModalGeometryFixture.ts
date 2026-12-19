export const modalWindowSensorID = 'navigation-window-geometry-sensor';

const windowBounds = { x: 0, y: 0, width: 880, height: 760 };
export function tallModalPresenter(side: 'left' | 'right' = 'right') {
  return {
    windowObservationID: '22486980-d496-40a3-86e8-4cfe1674a462',
    windowBounds,
    viewportBounds: windowBounds,
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    navigationSide: side,
    navigationWidth: 48,
    navigationFrame: {
      x: side === 'left' ? 16 : 816,
      y: 115,
      width: 48,
      height: 480,
    },
    attachedRailReceipt: '22486980-d496-40a3-86e8-4cfe1674a464',
  };
}

/** First attached modal contour, with no earlier vertical rail admission. */
export function firstShortModal(
  side: 'left' | 'right' = 'right',
  keyboard = 330,
) {
  const tall = tallModalPresenter(side);
  return {
    ...tall,
    navigationFrame: { ...tall.navigationFrame, height: 48 },
    attachedRailReceipt: '22486980-d496-40a3-86e8-4cfe1674a463',
    dockedKeyboardFrame: {
      x: 0,
      y: keyboard,
      width: 880,
      height: 760 - keyboard,
    },
  };
}
