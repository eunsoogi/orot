import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { OverviewReportKind } from './OverviewReportNavigation';

export type AnalysisProgress = { owner: number; kind: OverviewReportKind };
/** Each retained surface receives only its own report operations. */
export const OverviewAnalysisProgress = createContext<
  Dispatch<SetStateAction<AnalysisProgress | undefined>> | undefined
>(undefined);

/** Observe the exact stock operation, including local admission and durable
 * request settlement. A late finish cannot clear another owner's spinner. */
export function useOverviewWidgetActionProgress(
  owner: number | undefined,
  kind: OverviewReportKind,
) {
  const [active, setActive] = useState<{
    owner: number;
    token: symbol;
  }>();
  const publish = useContext(OverviewAnalysisProgress);
  const busy = active !== undefined && active.owner === owner;
  useLayoutEffect(() => {
    if (!busy || !publish) return;
    const progress = { owner: active.owner, kind };
    publish(progress);
    return () =>
      publish(current => (current === progress ? undefined : current));
  }, [active, busy, kind, publish]);
  return {
    busy,
    observe(startedOwner: number, operation: Promise<unknown>) {
      const token = Symbol();
      setActive({ owner: startedOwner, token });
      const settle = () =>
        setActive(current => (current?.token === token ? undefined : current));
      operation.then(settle, settle);
    },
  };
}
