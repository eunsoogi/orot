import { act } from '@testing-library/react-native';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
  standaloneHealthSummaryFixture as fixture,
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

const replacementText = 'Synthetic replacement database report text';

test.each([
  'one change',
  'second visible commit',
  'second covered commit',
] as const)(
  'replacement while a real A result is in flight: %s',
  async mode => {
    const b = await fixture(replacementText);
    const m = await mountedSavedReport();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>(done => {
      release = done;
    });
    const captured = new Promise<void>(done => {
      entered = done;
    });
    try {
      await act(async () => {
        await b.revise(85);
      });
      expect((await b.read())?.paragraphs).toContain(replacementText);
      expect(m.f.row.id).toBe(b.row.id);
      expect(m.f.row.createdAt).toBe(b.row.createdAt);
      const originalRead = m.f.reader.read.bind(m.f.reader);
      jest.spyOn(m.f.reader, 'read').mockImplementationOnce(async (...args) => {
        const result = await originalRead(...args);
        entered();
        await gate;
        return result;
      });
      await act(async () => {
        notifyCommittedAgentMemoryVisibility(m.f.protectedDatabase);
        await captured;
      });
      expect(m.ui.getByText(original)).toBeVisible();
      if (mode === 'second covered commit') await m.ui.rerender(m.scene(false));
      m.f.replaceOwner();
      jest.mocked(openGeneratedReportReader).mockResolvedValue(b.reader);
      if (mode !== 'one change')
        await act(async () =>
          notifyCommittedAgentMemoryVisibility(b.protectedDatabase),
        );
      if (mode === 'second covered commit') await m.ui.rerender(m.scene(true));
      await act(async () => release());
      expect({
        newBody: !!m.ui.queryByText(replacementText),
        old: !!m.ui.queryByText(original),
        unavailable: !!m.ui.queryByText(copy.unavailable),
      }).toEqual({ newBody: false, old: false, unavailable: true });
    } finally {
      release();
      await m.close();
      b.close();
    }
  },
);
