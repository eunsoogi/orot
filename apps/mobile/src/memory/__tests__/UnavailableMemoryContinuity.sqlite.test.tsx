import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedMemoryDatabase';
import '../testSupport/mockHistoricalMemoryDetail';
import { rowsOf } from '../../../test-support/rowsOf';
import { act, render, screen } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { resetHistoricalProtectionMock } from '../testSupport/historicalMemoryFixture';
import { unavailableMemorySituations } from '../testSupport/unavailableMemorySituations';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
beforeEach(resetHistoricalProtectionMock);

const turn = () => new Promise<void>(resolve => setImmediate(resolve));

const places = ['list', 'detail'] as const;
describe.each(places)('the shown text in the %s', place => {
  const situations = Object.keys(unavailableMemorySituations);
  const rows = new Set([
    ...rowsOf(places, place, situations),
    // Saved visit questions are looked up again only for the detail.
    ...situations.filter(
      name => place === 'detail' && name.startsWith('visit questions'),
    ),
  ]);
  test.each([...rows])(
    'stays through leaving, locking and an unrelated change: %s',
    async situation => {
      const file = await unavailableMemorySituations[situation]!();
      const app = captureDisplayTransitions();
      const monitor = monitorDisplayCommits();
      const content = () =>
        place === 'list' ? (
          <SavedMemoryBrowser />
        ) : (
          <SavedMemoryDetail memoryId={file.id} />
        );
      const testID =
        place === 'list'
          ? `saved-memory-entry-${file.id}`
          : 'saved-memory-verbatim';
      let reads = 0;
      const transact = file.db.transaction.bind(file.db);
      file.db.transaction = async work => {
        reads += 1;
        await turn();
        return transact(work);
      };
      try {
        const view = await render(content(), { wrapper: monitor.wrapper });
        try {
          const shown = await screen.findByTestId(testID);
          const expectShown = () => {
            expect(screen.queryByTestId(testID)).toBe(shown);
            expect(shown).toHaveTextContent(
              file.text.replace(/\s+/gu, ' ').trim(),
              { exact: false },
            );
          };
          monitor.watch(expectShown);
          const before = reads;
          await exerciseDisplayTransitions(app, expectShown);
          // Coming back is no reason to read a settled memory again.
          expect(reads).toBe(before);

          // Another memory changed. The list and the detail read again without
          // taking the text away, also when the screen renders in between.
          await act(async () => app.move('background'));
          notifyCommittedAgentMemoryVisibility(file.guarded);
          for (let step = 0; step < 30; step++) {
            await act(turn);
            await view.rerender(content());
            expectShown();
          }
          expect(reads).toBeGreaterThan(before);
          await act(async () => app.move('active'));
          expectShown();
        } finally {
          monitor.stop();
          await view.unmount();
        }
      } finally {
        app.restore();
        file.close();
      }
    },
  );
});
