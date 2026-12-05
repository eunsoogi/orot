import { act } from '@testing-library/react-native';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
} from '../testSupport/standaloneHealthSummaryFixture';
import { mountedSavedReport } from '../testSupport/mountedSavedReportDetail';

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

test.each([false, true])(
  'settled A body on return before the in-flight read settles, replace=%s',
  async exchanged => {
    const m = await mountedSavedReport();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(done => {
      release = done;
    });
    const began = new Promise<void>(done => {
      entered = done;
    });
    const readA = m.f.reader.read.bind(m.f.reader);
    try {
      jest.spyOn(m.f.reader, 'read').mockImplementationOnce(async (...args) => {
        const detail = await readA(...args);
        entered();
        await gate;
        return detail;
      });
      await act(async () => {
        notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
        await began;
      });
      await m.ui.rerender(m.scene(false));
      if (exchanged) m.f.replaceOwner();
      await m.ui.rerender(m.scene(true));
      const before = {
        body: !!m.ui.queryByText(original),
        denied: !!m.ui.queryByText(copy.unavailable),
      };
      await act(async () => release());
      if (exchanged) expect(m.ui.getByText(copy.unavailable)).toBeVisible();
      expect(before).toEqual({ body: !exchanged, denied: exchanged });
    } finally {
      release();
      await m.close();
    }
  },
);
