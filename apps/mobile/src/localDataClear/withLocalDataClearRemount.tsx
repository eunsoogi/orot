import type { ComponentType } from 'react';
import { useLocalDataClearEpoch } from './localDataClearSession';

/** Mounts the whole app anew after a clear. No screen keeps a deleted record,
 * and no open form keeps typed text that could still be saved. */
export function withLocalDataClearRemount<P extends object>(
  Component: ComponentType<P>,
) {
  return function LocalDataClearRemount(props: P) {
    return <Component key={useLocalDataClearEpoch()} {...props} />;
  };
}
