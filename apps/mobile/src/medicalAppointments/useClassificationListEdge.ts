import { useNavigationEdgeVerticalScroll } from '../navigation/navigationEdgeScroll';

/** Extends the native viewport beyond the feature's own trailing gutter.
 * Keep the existing result/confirmation/detail frames and row widths intact. */
export function useClassificationListEdge(
  ownerWidth: number,
  featureGutter: number,
) {
  return useNavigationEdgeVerticalScroll({
    ownerWidth,
    trailingGutter: featureGutter,
  });
}
