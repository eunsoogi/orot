import '../../../test-support/mocks/conversationExecution';
import { waitFor } from '@testing-library/react-native';
import { tablesNaming } from '../../storage/testSupport/savedDailyReportDays';
import {
  markedPatternStates,
  patternAnswer,
  withReopenedPattern,
} from '../testSupport/markedPattern';
import { withRecordsScreen } from '../testSupport/recordsScreen';
import { generatedReportCopy as copy } from '../text';

const row = 'generated-report-conversation:pattern';

test.each(markedPatternStates)(
  'Records shows a comparison that was %s as unavailable and deletes it after one confirmation',
  (_name, close) =>
    withReopenedPattern(close, db =>
      withRecordsScreen(db, async (ui, confirm) => {
        await ui.findByTestId(row);
        expect(
          ui.getAllByText(new RegExp(copy.unavailable.slice(0, 10), 'u')),
        ).toHaveLength(1);
        expect(ui.queryByText(new RegExp(patternAnswer, 'u'))).toBeNull();
        await confirm('conversation:pattern');
        await waitFor(() => expect(ui.queryByTestId(row)).toBeNull());
        expect(
          ui.getByTestId('generated-report-conversation:other'),
        ).toBeTruthy();
        expect(await tablesNaming(db, [patternAnswer])).toEqual([]);
      }),
    ),
);
