import {
  requireNativeComponent,
  StyleSheet,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import type { nativeHealthPlotInput } from './nativeHealthPlotInput';
import type { ChartBucketSelect } from './ChartRangeRenderer';
type NativeHealthPlot = NonNullable<ReturnType<typeof nativeHealthPlotInput>>;

type NativeSelection = NativeSyntheticEvent<{
  selection?: {
    x: string;
    seriesId: string;
    position: { x: number; y: number };
  } | null;
}>;
interface Props extends ViewProps {
  readonly plotJSON: string;
  readonly selectionEnabled: boolean;
  readonly onPlotSelection: (event: NativeSelection) => void;
}
const NativePlot = requireNativeComponent<Props>('AppHealthPlotView');

/** Private prototype. Existing ChartPlot/tooltip remain the only AX and selection owner. */
export function NativeHealthPlotView({
  plot,
  width,
  height,
  offsetY,
  onSelect,
}: {
  plot: NativeHealthPlot;
  width: number;
  height: number;
  offsetY: number;
  onSelect?: ChartBucketSelect;
}) {
  return (
    <NativePlot
      plotJSON={JSON.stringify(plot)}
      style={[styles.plot, { width, height }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      selectionEnabled={Boolean(onSelect)}
      onPlotSelection={({ nativeEvent: { selection } }) => {
        if (!onSelect) return;
        if (!selection) {
          onSelect(null);
          return;
        }
        if (
          !Number.isFinite(selection.position.x) ||
          !Number.isFinite(selection.position.y)
        )
          return;
        onSelect({
          ...selection,
          position: {
            x: selection.position.x,
            y: selection.position.y + offsetY,
          },
        });
      }}
    />
  );
}
const styles = StyleSheet.create({ plot: { overflow: 'hidden' } });
