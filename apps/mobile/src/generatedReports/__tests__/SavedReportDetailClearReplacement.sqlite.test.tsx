import { act, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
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
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';

test('a queued first read cannot bind to database B after clearing A on a covered route', async () => {
  const a = await fixture();
  const b = await fixture(replacementText);
  // #3142: only a directly cited row's deletion removes the report.
  await a.cite();
  await a.revise(85);
  await b.revise(85);
  const old = await a.read();
  expect(old?.paragraphs).toContain(original);
  expect((await b.read())?.paragraphs).toContain(replacementText);
  expect(a.row.id).toBe(b.row.id);
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const control = jest
    .spyOn(a.reader, 'read')
    .mockImplementationOnce(async () => {
      await gate;
      return old;
    });
  jest.mocked(openGeneratedReportReader).mockResolvedValue(a.reader);
  const scene = (active: boolean) => (
    <NavigationMotionContext.Provider value>
      <GeneratedReportDetailDestination row={a.row} active={active} />
    </NavigationMotionContext.Provider>
  );
  const ui = await render(scene(true));
  try {
    await waitFor(() => expect(control).toHaveBeenCalledTimes(1));
    await ui.rerender(scene(false));
    await act(async () => {
      const records = createRecordRepository(a.protectedDatabase);
      expect(
        await commitHealthKitChanges(records, async w =>
          Number(await w.delete('health_observation', a.inside.id)),
        ),
      ).toBe(1);
      expect(await a.body()).toBeUndefined();
      notifyLocalDataCleared();
      a.replaceOwner();
      jest.mocked(openGeneratedReportReader).mockResolvedValue(b.reader);
    });
    await ui.rerender(scene(true));
    await act(async () => release());
    expect({
      b: !!ui.queryByText(replacementText),
      unavailable: !!ui.queryByText(copy.unavailable),
    }).toEqual({ b: false, unavailable: true });
  } finally {
    release();
    await ui.unmount();
    AppState.currentState = previous;
    a.close();
    b.close();
  }
});
