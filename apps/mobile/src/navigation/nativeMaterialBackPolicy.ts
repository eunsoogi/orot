// On iOS 26 the native stack uses full-width interactive back by default.
// Library rows own horizontal gestures in the route interior; UIKit keeps
// physical edge Back and the existing route removal guard.
export function fullScreenGestureForRoute(route: string | undefined) {
  if (
    route === 'saved-recordings' ||
    route === 'manual-history' ||
    route === 'generated-reports' ||
    route === 'saved-research'
  )
    return false;
  return undefined;
}
