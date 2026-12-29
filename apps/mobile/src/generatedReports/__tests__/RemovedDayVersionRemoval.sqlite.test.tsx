import '../../../test-support/mocks/conversationExecution';
import { waitFor } from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  first,
  replacedDay,
  savedRuns,
  second,
} from '../../storage/testSupport/replacedDailyReport';
import {
  leaveUnverified,
  rewriteRun,
} from '../../storage/testSupport/unavailableSummaries';
import { withRecordsScreen } from '../testSupport/recordsScreen';
import { generatedReportCopy as copy } from '../text';

/** Records over the versions of one day, after the database was reopened. */
const withRecords = (
  prepare: (
    database: Parameters<typeof replacedDay>[0],
  ) => Promise<unknown> | void,
  run: (
    ui: Parameters<Parameters<typeof withRecordsScreen>[1]>[0],
    confirm: (id: string) => Promise<void>,
    runs: () => ReturnType<typeof savedRuns>,
  ) => Promise<void>,
) =>
  withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await prepare(f.database);
    f.reopen();
    await withRecordsScreen(f.database, (ui, confirm) =>
      run(
        ui,
        id => confirm(`summary:${id}`),
        () => savedRuns(f.database),
      ),
    );
  });

test('Records deletes a closed older version of a day whose current version is gone', () =>
  withRecords(
    database =>
      database
        .execute('DELETE FROM symptom_summary_runs WHERE id = ?', [second])
        .then(() => undefined),
    async (ui, confirm, runs) => {
      await ui.findByTestId(`generated-report-summary:${first}`);
      expect(
        ui.getByText(new RegExp(copy.unavailable.slice(0, 10), 'u')),
      ).toBeTruthy();
      expect(await runs()).toHaveLength(1);
      await confirm(first);
      await waitFor(() =>
        expect(
          ui.queryByTestId(`generated-report-summary:${first}`),
        ).toBeNull(),
      );
      expect(await runs()).toEqual([]);
    },
  ));

test('Records deletes a closed older version and keeps the current version of its day', () =>
  withRecords(
    async database => {
      // A rewritten row has no display receipt, so this version stays closed.
      await rewriteRun(database, first, '$.modelId', 'synthetic-rewritten');
    },
    async (ui, confirm, runs) => {
      await ui.findByTestId(`generated-report-summary:${second}`);
      expect(
        ui.getByText(new RegExp(copy.unavailable.slice(0, 10), 'u')),
      ).toBeTruthy();
      expect(await runs()).toHaveLength(2);
      await confirm(first);
      await waitFor(() =>
        expect(
          ui.queryByTestId(`generated-report-summary:${first}`),
        ).toBeNull(),
      );
      expect(ui.getByTestId(`generated-report-summary:${second}`)).toBeTruthy();
      expect(await runs()).toMatchObject([{ id: second }]);
    },
  ));

test.each([
  ['a readable', () => {}],
  [
    'an unavailable',
    (database: Parameters<typeof replacedDay>[0]) =>
      leaveUnverified(database, second),
  ],
])(
  'one confirmation on %s current version removes the day with its older versions',
  (_name, change) =>
    withRecords(change, async (ui, confirm, runs) => {
      await ui.findByTestId(`generated-report-summary:${first}`);
      await confirm(second);
      await waitFor(() =>
        expect(ui.queryByTestId(/^generated-report-summary:/u)).toBeNull(),
      );
      expect(await runs()).toEqual([]);
    }),
);
