export const liveRailReceipt = '788359e3-eaaa-44b6-adf2-343a921ea405';

/** What the native sensor reports for a window of its own, with or without a rail. */
export function modalGeometry(side: 'left' | 'right' | 'compact') {
  return {
    windowObservationID: 'd9c660be-76b3-45e0-89bd-a5baa7d4cf23',
    windowBounds: {
      x: 0,
      y: 0,
      width: side === 'compact' ? 360 : 880,
      height: 760,
    },
    safeAreaInsets: {
      top: 34,
      right: 0,
      bottom: 16,
      left: side === 'left' ? 84 : 0,
    },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: side !== 'compact',
    ...(side === 'compact'
      ? {}
      : {
          navigationSide: side,
          attachedRailReceipt: liveRailReceipt,
          navigationFrame: {
            x: side === 'left' ? 16 : 816,
            y: 42,
            width: 48,
            height: 670,
          },
        }),
  };
}
