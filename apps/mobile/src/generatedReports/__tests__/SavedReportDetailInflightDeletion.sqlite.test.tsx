import { act, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { generatedReportCopy as copy } from '../text';
import { holdMockHealthSummaryProtection as nativeProtection } from '../testSupport/standaloneHealthSummaryFixture';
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

test.each(['active', 'background'] as const)(
  'cited source deletion cancels an in-flight refresh of a visible body during %s',
  async phase => {
    const m = await mountedSavedReport();
    const readers = jest.spyOn(m.f.reader, 'read');
    const captured = await m.f.read();
    if (!captured) throw new Error('missing seed report');
    let release!: () => void;
    let resolveEntry!: () => void;
    let reading: AbortSignal | undefined;
    const wait = new Promise<void>(done => {
      release = done;
    });
    const entered = new Promise<void>(done => {
      resolveEntry = done;
    });
    try {
      readers.mockImplementationOnce(async (_row, signal) => {
        reading = signal;
        resolveEntry();
        await wait;
        return captured;
      });
      await act(async () => {
        notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
        await entered;
      });
      AppState.currentState = phase;
      // #3142: only a directly cited row's deletion removes the report.
      await m.f.cite();
      const records = createRecordRepository(m.f.protectedDatabase);
      await act(async () =>
        expect(
          await commitHealthKitChanges(records, async w =>
            Number(await w.delete('health_observation', m.f.inside.id)),
          ),
        ).toBe(1),
      );
      expect(await m.f.body()).toBeUndefined();
      const stopped = reading?.aborted;
      await act(async () => release());
      AppState.currentState = 'active';
      await m.ui.rerender(m.scene(true));
      await waitFor(() =>
        expect(m.ui.getByText(copy.unavailable)).toBeVisible(),
      );
      expect(stopped).toBe(true);
    } finally {
      release();
      await m.close();
    }
  },
);
