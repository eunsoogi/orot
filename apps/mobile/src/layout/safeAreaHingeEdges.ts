import { createContext, useContext } from 'react';
import { type NavigationSurfaceEdge } from '../navigation/MeasuredNavigationSurface';

/** Edges of a pane that face a hinge rather than the device's safe edge. */
export interface SafeAreaHingeEdges {
  readonly top: boolean;
  readonly bottom: boolean;
}

export const NO_HINGE_EDGES: SafeAreaHingeEdges = { top: false, bottom: false };

/**
 * Lets a layout confined to one pane of a horizontal fold tell the
 * `SafeAreaLayout` inside it which edges meet the hinge, so neither the
 * device's top nor its home-indicator inset is added at that edge.
 */
export const SafeAreaHingeEdgesContext =
  createContext<SafeAreaHingeEdges>(NO_HINGE_EDGES);

export function useSafeAreaHingeEdges(): SafeAreaHingeEdges {
  return useContext(SafeAreaHingeEdgesContext);
}

/** Drops the safe-area edges that face a hinge. */
export function withoutHingeEdges(
  edges: readonly NavigationSurfaceEdge[],
  hinge: SafeAreaHingeEdges,
): NavigationSurfaceEdge[] {
  return edges.filter(
    edge =>
      !(edge === 'top' && hinge.top) && !(edge === 'bottom' && hinge.bottom),
  );
}
