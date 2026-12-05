import { act } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
  standaloneHealthSummaryFixture as fixture,
} from '../testSupport/standaloneHealthSummaryFixture';

jest.mock('../readers', () => ({
  ...jest.requireActual('../readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  nativeProtection();
});

const replacementText = 'Synthetic replacement database report text';

import { render } from '@testing-library/react-native';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';

import { fireEvent } from '@testing-library/react-native';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';

// The list selected an actual row from A, and the detail already obtained A’s reader.
test.each([
  'same owner, pending',
  'new owner, pending',
  'same owner, retry',
  'new owner, retry',
] as const)(
  'preserves the database of a selected list row before the first body: %s',
  async mode => {
    const a = await fixture(),
      b = await fixture(replacementText);
    const oldPhase = AppState.currentState;
    AppState.currentState = 'active';
    await a.revise(85);
    await b.revise(85);
    expect((await b.read())?.paragraphs).toContain(replacementText);
    expect(b.row.id).toBe(a.row.id);
    expect(b.row.createdAt).toBe(a.row.createdAt);
    const held = mode.endsWith('pending');
    const exchanged = mode.startsWith('new owner');
    const readA = a.reader.read.bind(a.reader);
    let release!: () => void;
    const gate = new Promise<void>(done => {
      release = done;
    });
    let entered!: () => void;
    const began = new Promise<void>(done => {
      entered = done;
    });
    jest.spyOn(a.reader, 'read').mockImplementationOnce(async (...args) => {
      if (!held) {
        await a.database.execute(
          'SELECT qa_missing_column FROM symptom_summary_runs',
        );
        throw Error('SQLite was expected to reject the bad column');
      }
      const data = await readA(...args);
      entered();
      await gate;
      return data;
    });
    jest.mocked(openGeneratedReportReader).mockResolvedValue(a.reader);
    const ui = await render(
      <NavigationMotionContext.Provider value>
        <GeneratedReportDetailDestination row={a.row} active />
      </NavigationMotionContext.Provider>,
    );
    try {
      if (held) await began;
      else await ui.findByTestId('generated-report-detail-retry');
      if (exchanged) {
        a.replaceOwner();
        jest.mocked(openGeneratedReportReader).mockResolvedValue(b.reader);
      }
      if (held) {
        await act(async () =>
          notifyCommittedAgentMemoryVisibility(
            exchanged ? b.protectedDatabase : a.protectedDatabase,
          ),
        );
        await act(async () => release());
      } else {
        await fireEvent.press(ui.getByTestId('generated-report-detail-retry'));
      }
      if (exchanged)
        expect({
          b: !!ui.queryByText(replacementText),
          unavailable: !!ui.queryByText(copy.unavailable),
        }).toEqual({ b: false, unavailable: true });
      else expect(await ui.findByText(original)).toBeVisible();
    } finally {
      release();
      await ui.unmount();
      AppState.currentState = oldPhase;
      a.close();
      b.close();
    }
  },
);
