import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedMemoryDatabase';
import '../testSupport/mockHistoricalMemoryDetail';
import { createAgentMemory } from '@orot/agent-memory';
import { render, screen } from '@testing-library/react-native';
import {
  edited,
  questionKinds,
  withReviewMemory,
} from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import { t } from '../../i18n';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { resetHistoricalProtectionMock } from '../testSupport/historicalMemoryFixture';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
beforeEach(resetHistoricalProtectionMock);

test.each(questionKinds)(
  'after three edits, the earlier memories are shown as past records: %s',
  async kind => {
    const actual =
      jest.requireActual<typeof import('@orot/agent-memory')>(
        '@orot/agent-memory',
      );
    jest
      .mocked(createAgentMemory)
      .mockImplementationOnce(actual.createAgentMemory);
    await withReviewMemory(kind, async s => {
      for (const n of [1, 2, 3]) await s.save(edited(await s.reopen(), n));
      const rows = await s.stored();
      expect(rows).toHaveLength(4);
      const owner = guardedNativeDatabase(s.database);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(database => database === owner);

      const list = await render(<SavedMemoryBrowser />);
      for (const [index, row] of rows.entries()) {
        const entry = await screen.findByTestId(`saved-memory-entry-${row.id}`);
        expect(entry).toHaveTextContent(row.text.replace(/\s+/gu, ' ').trim(), {
          exact: false,
        });
        if (index < 3)
          expect(entry).toHaveTextContent('AI가 재사용하지 않아요', {
            exact: false,
          });
        else
          expect(entry).not.toHaveTextContent('AI가 재사용하지 않아요', {
            exact: false,
          });
      }
      await list.unmount();

      for (const [index, row] of rows.entries()) {
        const detail = await render(<SavedMemoryDetail memoryId={row.id} />);
        expect(
          (await screen.findByTestId('saved-memory-verbatim')).props.children,
        ).toBe(row.text);
        expect(
          Boolean(screen.queryByText(t('savedMemory.historicalSnapshot'))),
        ).toBe(index < 3);
        await detail.unmount();
      }
      expect(await s.stored()).toEqual(rows);
    });
  },
);
