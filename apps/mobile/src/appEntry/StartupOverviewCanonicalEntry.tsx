import {
  createContext,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  StartupOverviewRevealFrame,
  type StartupOverviewEntryState,
} from './StartupOverviewRevealFrame';
import type { StartupOverviewReportOwner } from '../routes/overview/StartupOverviewReportPreparation';

type Source = 'url' | 'reply' | 'reminders';
type Result = 'settled' | 'unavailable';

export const StartupInitialEntry = createContext<
  | {
      classify(source: Source, result: Result): void;
      explicit(): void;
      subscribeRetry(listener: () => void): () => void;
    }
  | undefined
>(undefined);

/** All evidence comes from the existing canonical inbox workers, never from a
 * second peek/consume or from elapsed time. Explicit navigation wins. */
export function StartupOverviewCanonicalEntry({
  reportOwner,
  children,
}: {
  reportOwner: StartupOverviewReportOwner;
  children: ReactNode;
}) {
  const [source, setSource] = useState<Partial<Record<Source, Result>>>({});
  const [explicit, setExplicit] = useState(false);
  const [retryListeners] = useState(() => new Set<() => void>());
  const actor = useMemo(
    () => ({
      classify(lane: Source, result: Result) {
        setSource(current =>
          current[lane] === result ? current : { ...current, [lane]: result },
        );
      },
      explicit() {
        setExplicit(true);
      },
      subscribeRetry(listener: () => void) {
        retryListeners.add(listener);
        return () => {
          retryListeners.delete(listener);
        };
      },
    }),
    [retryListeners],
  );
  const retry = useCallback(() => {
    setSource({});
    retryListeners.forEach(listener => listener());
  }, [retryListeners]);
  const lanes = [source.url, source.reply, source.reminders];
  const entry: StartupOverviewEntryState = explicit
    ? 'explicit'
    : lanes.includes('unavailable')
      ? 'failed'
      : lanes.every(result => result === 'settled')
        ? 'overview'
        : 'arbitrating';
  return (
    <StartupInitialEntry.Provider value={actor}>
      <StartupOverviewRevealFrame
        entry={entry}
        holdingMinimum={false}
        reportOwner={reportOwner}
        onRetry={retry}
      >
        {children}
      </StartupOverviewRevealFrame>
    </StartupInitialEntry.Provider>
  );
}
