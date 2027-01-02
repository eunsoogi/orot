import { screen } from '@testing-library/react-native';
import type { RangeDrawing } from '../NativeRangePlot';
/** Inspect the actual native drawing contract, not a reconstructed SVG test tree. */
export function mountedRangeDrawings() {
  return screen
    .queryAllByTestId('chart-range-native-drawing', {
      includeHiddenElements: true,
    })
    .map(node => node.props.drawing as RangeDrawing);
}
export function mountedRangeMarks(kind: RangeDrawing['marks'][number]['kind']) {
  return mountedRangeDrawings()
    .flatMap(plot => plot.marks)
    .filter(mark => mark.kind === kind);
}
