import { render, screen, within } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { readStartupOverviewReports } from '../../../routes/overview/readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from '../../../routes/overview/StartupOverviewReportViews';

function Preview() {
  return useStartupOverviewReportViews().possibility ?? null;
}

/** The startup (splash) preview of the saved Disease Possibility shows the
 * saved source `label` as an inert chip, `runs` times, with no document query. */
export async function expectStartupPreview(
  database: SqlDatabase,
  label: string,
  runs = 7,
) {
  const controller = new AbortController();
  let shown = 0;
  try {
    for (let run = 0; run < runs; run++) {
      const reports = await readStartupOverviewReports({
        database,
        isCurrentDatabase: candidate => candidate === database,
        signal: controller.signal,
        selected: new Set(['possibility']),
      });
      expect(reports.possibility.status).toBe('ready');
      const view = await render(
        <StartupOverviewReportInputs.Provider
          value={{ state: 'checked', reports }}
        >
          <Preview />
        </StartupOverviewReportInputs.Provider>,
      );
      try {
        const widget = screen.getByTestId('overview-possibility-artifact');
        expect(within(widget).getByText(label)).toBeVisible();
        shown++;
      } finally {
        await view.unmount();
      }
    }
  } finally {
    controller.abort();
  }
  expect(shown).toBe(runs);
}
