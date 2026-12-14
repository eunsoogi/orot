import { act, fireEvent, render } from '@testing-library/react-native';
import { useState } from 'react';
import { AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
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

// A row tapped in the catalog stays bound to the database it was listed from,
// even when that database is replaced before the detail's first reader opens.

test.each(['same', 'replace', 'revised'])(
  'catalog row is bound across first detail reader acquisition %s',
  async mode => {
    const a = await fixture(),
      b = await fixture(replacementText);
    const old = AppState.currentState;
    AppState.currentState = 'active';
    await a.revise(85);
    await b.revise(85);
    let release!: () => void;
    const gate = new Promise<void>(r => {
      release = r;
    });
    let attempted!: () => void;
    const entered = new Promise<void>(r => {
      attempted = r;
    });
    let switched = false;
    jest.mocked(openGeneratedReportReader).mockImplementation(async () => {
      attempted();
      await gate;
      return switched ? b.reader : a.reader;
    });
    const ownership = { isCurrent: () => true, subscribe: () => () => {} };
    function Journey() {
      const [row, pick] = useState<typeof a.row>();
      return row ? (
        <GeneratedReportDetailDestination row={row} active />
      ) : (
        <GeneratedReportBrowser
          destination
          ownership={ownership}
          open={async () => a.reader}
          onOpenDestination={pick}
        />
      );
    }
    const ui = await render(
      <NavigationMotionContext.Provider value>
        <Journey />
      </NavigationMotionContext.Provider>,
    );
    try {
      const row = await ui.findByTestId('generated-report-' + a.row.key);
      await fireEvent.press(row);
      await entered;
      if (mode === 'replace') {
        a.replaceOwner();
        switched = true;
      }
      if (mode === 'revised') {
        await a.database.execute(
          'UPDATE symptom_summary_runs SET model_name=? WHERE id=?',
          ['synthetic-revised', a.row.id],
        );
      }
      await act(async () => release());
      if (switched || mode === 'revised')
        expect({
          shown: !!ui.queryByText(replacementText),
          withdrew: !!ui.queryByText(copy.unavailable),
        }).toEqual({ shown: false, withdrew: true });
      else expect(await ui.findByText(original)).toBeVisible();
    } finally {
      release();
      await ui.unmount();
      AppState.currentState = old;
      a.close();
      b.close();
    }
  },
);
