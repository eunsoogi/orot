import type { ReactNode } from 'react';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
import { resolveNavigationOcclusion } from '../../navigation/navigationLayout';

export function scrollEdgePage() {
  const outer = { x: 0, y: 0, width: 466, height: 678 };
  const right = {
    side: 'right',
    windowFrame: outer,
    viewportFrame: outer,
    availableContentFrame: { ...outer, width: 382 },
    navigationFrame: null,
    reservedRegions: [],
  } satisfies NavigationContentFrame;
  const bottom = {
    ...right,
    side: 'bottom',
    availableContentFrame: outer,
  } satisfies NavigationContentFrame;
  const occlusion = resolveNavigationOcclusion({
    placement: 'right',
    reservedRightWidth: 84,
    systemBottomInset: 34,
    measuredBottomActionOcclusion: 40,
    systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
  });
  const page = (child: ReactNode, frame: NavigationContentFrame = right) => (
    <NavigationContentFrameContext.Provider value={frame}>
      <NavigationOcclusionContext.Provider value={occlusion}>
        {child}
      </NavigationOcclusionContext.Provider>
    </NavigationContentFrameContext.Provider>
  );
  return { bottom, page };
}
