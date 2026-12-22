import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import {
  leavePeriodsUnverified,
  restoreOlderReportFormat,
} from '../../storage/testSupport/olderReportFormat';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
} from '../testSupport/standaloneHealthSummaryFixture';

test.each([
  ['a marker', false],
  ['an unverified period', true],
])(
  'the Records screen shows the saved text that an earlier build closed with %s, also during a lock',
  async (_reason, unverified) => {
    const native = nativeProtection();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await withSavedReports(
        async f => {
          await restoreOlderReportFormat(f.db);
          if (unverified) await leavePeriodsUnverified(f.db);
          else
            await f.repository.put('health_observation', {
              ...f.inside,
              provenance: { ...f.inside.provenance, origin: 'derived' },
            });
        },
        async opened => {
          await opened.summaries.prepareRetentionGuards();
          const reader = createGeneratedReportReader(
            opened.database,
            { data: opened.unopened, records: async () => opened.repository },
            () => opened.state.owner,
          );
          jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
          const row = (await reader.list()).find(
            item => item.id === 'health-summary',
          );
          const ui = await render(
            <NavigationMotionContext.Provider value>
              <GeneratedReportDetailDestination active row={row!} />
            </NavigationMotionContext.Provider>,
          );
          try {
            const shown = async () => {
              expect(await ui.findByText(original)).toBeVisible();
              expect(ui.queryByText(copy.unavailable)).toBeNull();
            };
            await shown();
            await act(() => native.lock());
            await shown();
            expect(opened.unopened).not.toHaveBeenCalled();
          } finally {
            await ui.unmount();
          }
        },
      );
    } finally {
      AppState.currentState = previous;
    }
  },
);
