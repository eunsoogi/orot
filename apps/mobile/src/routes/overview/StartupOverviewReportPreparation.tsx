import { useStartupOverviewCommittedSelection } from '../../appEntry/StartupOverviewViewReceipts';
import { useEffect, useState, type ReactNode } from 'react';
import type { SqlDatabase } from '@orot/storage';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  type StartupOverviewReportInput,
} from './StartupOverviewReportViews';

export type StartupOverviewReportOwner = {
  database: SqlDatabase;
  isCurrentDatabase: (candidate: SqlDatabase) => boolean;
};

/** Pre-reveal read owner only. On failure the stock widgets render their actual
 * error states rather than waiting or classifying absent authority as empty. */
export function StartupOverviewReportPreparation({
  owner,
  possibility,
  children,
  attempt = 0,
}: {
  owner?: StartupOverviewReportOwner | undefined;
  possibility: boolean;
  children: ReactNode;
  attempt?: number;
}) {
  // Bumped by a committed deletion, clear or visibility change of the
  // startup session so the preview reads that change once.
  const [changes, setChanges] = useState(0);
  const [receipt, setReceipt] = useState<{
    owner?: StartupOverviewReportOwner | undefined;
    possibility: boolean;
    input: StartupOverviewReportInput;
    attempt: number;
    changes: number;
  }>();
  useEffect(() => {
    if (!possibility || !owner) return;
    const controller = new AbortController();
    const publish = (input: StartupOverviewReportInput) => {
      if (!controller.signal.aborted)
        setReceipt({ owner, possibility, input, attempt, changes });
    };
    const unavailable = () => publish({ state: 'unavailable' });
    let final = false;
    const selected = new Set<'possibility'>(['possibility']);
    readStartupOverviewReports({
      ...owner,
      selected,
      signal: controller.signal,
      onRetired: unavailable,
      // Show each settled widget without waiting for its sibling's read.
      onProgress: progress => {
        if (!final) publish({ state: 'loading', progress });
      },
      onChanged: () => {
        if (!controller.signal.aborted) setChanges(value => value + 1);
      },
    })
      .then(reports => {
        final = true;
        if (reports.current()) publish({ state: 'checked', reports });
        else unavailable();
      })
      .catch(() => {
        final = true;
        unavailable();
      });
    return () => controller.abort();
  }, [owner, possibility, attempt, changes]);
  const exact =
    receipt &&
    receipt.owner === owner &&
    receipt.attempt === attempt &&
    receipt.changes === changes &&
    receipt.possibility === possibility;
  return (
    <StartupOverviewReportInputs.Provider
      value={
        exact
          ? receipt.input
          : owner || !possibility
            ? { state: 'loading' }
            : { state: 'unavailable' }
      }
    >
      {children}
    </StartupOverviewReportInputs.Provider>
  );
}

/** Use only positively committed widget selection, including its displayed
 * fallback. A pending widget selection cannot authorize even a speculative read. */
export function StartupOverviewSelectedReportPreparation({
  owner,
  children,
  attempt = 0,
}: {
  owner?: StartupOverviewReportOwner | undefined;
  children: ReactNode;
  attempt?: number;
}) {
  const selection = useStartupOverviewCommittedSelection();
  const expected =
    selection?.state === 'pending' ? undefined : selection?.expects;
  return (
    <StartupOverviewReportPreparation
      attempt={attempt}
      owner={selection?.state === 'resolved' ? owner : undefined}
      possibility={expected?.has('possibility') === true}
    >
      {children}
    </StartupOverviewReportPreparation>
  );
}
