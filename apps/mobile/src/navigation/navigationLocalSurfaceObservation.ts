import type {
  NavigationGeometryInsets,
  NavigationGeometryRect,
} from './navigationGeometryContracts';

export type NavigationLocalSurfaceMetric = {
  readonly generation: number;
  readonly revision: number;
  readonly frame: NavigationGeometryRect;
  readonly insets: NavigationGeometryInsets;
};

export type NavigationLocalSurfaceReading =
  | NavigationLocalSurfaceMetric
  | {
      readonly generation: number;
      readonly revision: number;
      readonly detached: true;
    };

export type NavigationLocalSurfaceState = {
  readonly generation: number;
  readonly revision: number;
  readonly metric: NavigationLocalSurfaceMetric | null;
  readonly lastMeasured: NavigationLocalSurfaceMetric | null;
};

export const initialLocalSurfaceState: NavigationLocalSurfaceState = {
  generation: 0,
  revision: 0,
  metric: null,
  lastMeasured: null,
};

export function updateLocalSurface(
  current: NavigationLocalSurfaceState,
  reading: NavigationLocalSurfaceReading,
): NavigationLocalSurfaceState {
  const { generation, revision } = reading;
  if (
    !Number.isSafeInteger(generation) ||
    generation <= 0 ||
    !Number.isSafeInteger(revision) ||
    revision <= 0 ||
    generation < current.generation ||
    (generation === current.generation && revision <= current.revision)
  )
    return current;
  if ('detached' in reading) {
    return { ...current, generation, revision, metric: null };
  }
  // An earlier delivery from a retired attachment cannot resurrect it.
  if (generation === current.generation && current.metric === null)
    return current;
  const { frame, insets } = reading;
  if (
    !frame ||
    !insets ||
    ![frame.x, frame.y, frame.width, frame.height].every(Number.isFinite) ||
    frame.width <= 0 ||
    frame.height <= 0 ||
    ![insets.top, insets.right, insets.bottom, insets.left].every(
      value => Number.isFinite(value) && value >= 0,
    )
  )
    return current;
  return { generation, revision, metric: reading, lastMeasured: reading };
}
