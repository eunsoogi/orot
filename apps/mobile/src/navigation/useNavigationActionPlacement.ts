import { useContext } from 'react';
import { useNavigationGeometry } from './NavigationGeometryProvider';
import { navigationPageActionPlacement } from './navigationDuoGeometry';
import { NavigationRootLayoutContext } from './navigationRootLayout';

/** Registered route actions float at the top unless a real side rail owns them. */
export function useNavigationActionPlacement(
  floatWithoutRail: Parameters<typeof navigationPageActionPlacement>[2] = 'all',
): 'contextual' | 'header' {
  const geometry = useNavigationGeometry();
  const { placement } = useContext(NavigationRootLayoutContext);
  return navigationPageActionPlacement(geometry, placement, floatWithoutRail);
}
