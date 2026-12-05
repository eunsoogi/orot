import { render, screen, waitFor } from '@testing-library/react-native';
import { useContext, useLayoutEffect } from 'react';
import { Text } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import {
  createStartupOverviewSettlement,
  useStartupOverviewSplash,
} from '../../../appEntry/startupOverviewSettlement';
import {
  StartupOverviewViewReceipts,
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../../../appEntry/StartupOverviewViewReceipts';
import { collectStartupOverviewReceipts } from '../../../appEntry/collectStartupOverviewReceipts';
import { StartupOverviewSelectedReportPreparation } from '../StartupOverviewReportPreparation';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from '../StartupOverviewReportViews';

const selection = {
  state: 'resolved',
  expects: new Set(['healthSummary', 'possibility'] as const),
} as const;

/** Mount the cold-launch At a Glance preview over a seeded synthetic archive
 * until the startup splash settles, recording every preview input state. */
export async function mountStartupPreview(database: SqlDatabase) {
  const states: string[] = [];
  function ReportViews() {
    const input = useContext(StartupOverviewReportInputs);
    useLayoutEffect(() => {
      states.push(input?.state ?? 'none');
    });
    useStartupOverviewSelectionReceipt(selection);
    useStartupOverviewGroupReceipt('nextVisit', 'verified-empty');
    useStartupOverviewGroupReceipt('savedVisitQuestions', 'verified-empty');
    useStartupOverviewGroupReceipt('dailySummary', 'verified-empty');
    useStartupOverviewGroupReceipt('ordinary', 'ready');
    const reports = useStartupOverviewReportViews();
    return (
      <>
        {reports.summary}
        {reports.possibility}
      </>
    );
  }
  const startup = createStartupOverviewSettlement();
  const lease = startup.claim();
  const scope = collectStartupOverviewReceipts(frame => {
    lease?.commit(frame);
  });
  const owner = {
    database,
    isCurrentDatabase: (candidate: SqlDatabase) => candidate === database,
  };
  function Mounted({ floor }: { floor: boolean }) {
    const hold = useStartupOverviewSplash(startup, floor);
    return (
      <StartupOverviewViewReceipts.Provider value={scope}>
        <StartupOverviewSelectedReportPreparation owner={owner}>
          <ReportViews />
        </StartupOverviewSelectedReportPreparation>
        <Text>{hold ? 'held startup' : 'visible overview'}</Text>
      </StartupOverviewViewReceipts.Provider>
    );
  }
  const view = await render(<Mounted floor />);
  await waitFor(() => expect(startup.getSnapshot()).toBe('settled'));
  await view.rerender(<Mounted floor={false} />);
  expect(screen.getByText('visible overview')).toBeVisible();
  return {
    states,
    async unmount() {
      await view.unmount();
      scope.retire();
      lease?.retire();
    },
  };
}
