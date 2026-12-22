import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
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
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { createGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';

/** Records over the saved database, with the device unlocked. */
async function withRecords(
  prepare: (
    database: Parameters<typeof replacedDay>[0],
  ) => Promise<unknown> | void,
  run: (
    ui: Awaited<ReturnType<typeof render>>,
    confirm: (id: string) => Promise<void>,
    runs: () => ReturnType<typeof savedRuns>,
  ) => Promise<void>,
) {
  await withReopenableDatabase(async f => {
    await replacedDay(f.database);
    await prepare(f.database);
    f.reopen();
    const database = guardedNativeDatabase(f.database);
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      begin: async () => false,
      end: () => {},
      isActive: async () => false,
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const reader = createGeneratedReportReader(
      database,
      undefined,
      owner => owner === database,
    );
    const ui = await render(
      <GeneratedReportBrowser
        destination
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        open={async () => reader}
      />,
    );
    try {
      await run(
        ui,
        async id => {
          const row = await ui.findByTestId(`generated-report-summary:${id}`);
          await fireEvent(row, 'accessibilityAction', {
            nativeEvent: { actionName: 'remove-catalog-material' },
          });
          await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
          expect(alert.mock.calls[0]?.slice(0, 2)).toEqual([
            copy.catalogRemove,
            copy.catalogRemoveConfirmation,
          ]);
          await act(async () => {
            alert.mock.calls[0]?.[2]
              ?.find(button => button.style === 'destructive')
              ?.onPress?.();
          });
        },
        () => savedRuns(f.database),
      );
    } finally {
      await ui.unmount();
      alert.mockRestore();
      AppState.currentState = phase;
    }
  });
}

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
