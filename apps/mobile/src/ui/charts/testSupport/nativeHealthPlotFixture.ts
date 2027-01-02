import { screen } from '@testing-library/react-native';
import type { nativeHealthPlotInput } from '../nativeHealthPlotInput';
import type { ChartBucketSelect } from '../ChartRangeRenderer';

type Host = NonNullable<typeof screen.root>;
type Model = NonNullable<ReturnType<typeof nativeHealthPlotInput>>;
type Selection = Parameters<ChartBucketSelect>[0];

/** Observe the existing native-view host adapter; no chart geometry or vendor callbacks are mocked. */
function nativeViews(node: Host | null): Host[] {
  if (!node) return [];
  return [
    ...(node.type === 'AppHealthPlotView' ? [node] : []),
    ...node.children.flatMap(child =>
      typeof child === 'string' ? [] : nativeViews(child),
    ),
  ];
}

export function nativePlotModel(node: Host): Model {
  return JSON.parse(node.props.plotJSON) as Model;
}

export function nativeHealthPlots(kind?: Model['kind']): Host[] {
  return nativeViews(screen.root).filter(
    node => !kind || nativePlotModel(node).kind === kind,
  );
}

export function nativeHealthPlot(kind: Model['kind']): Host {
  const plots = nativeHealthPlots(kind);
  if (plots.length !== 1)
    throw new Error(`Expected one ${kind} native plot, found ${plots.length}`);
  return plots[0]!;
}

/** Direct native event wiring only; actual touch/hit testing remains native evidence. */
export function emitNativePlotSelection(node: Host, selection: Selection) {
  node.props.onPlotSelection({ nativeEvent: { selection } });
}
