import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedMemoryDatabase';
import '../testSupport/mockHistoricalMemoryDetail';
import { render, screen } from '@testing-library/react-native';
import { createAgentMemory } from '@orot/agent-memory';
import { t } from '../../i18n';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { resetHistoricalProtectionMock } from '../testSupport/historicalMemoryFixture';
import { unavailableMemorySituations } from '../testSupport/unavailableMemorySituations';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
beforeEach(resetHistoricalProtectionMock);

const placeholder = /이 기억의 저장된 내용을 표시할 수 없어요/u;

test.each(Object.keys(unavailableMemorySituations))(
  'list and detail show the saved text of %s',
  async situation => {
    const file = await unavailableMemorySituations[situation]!();
    const stored = async () =>
      (
        await file.db.execute(
          'SELECT id, record_json FROM agent_memory_records',
        )
      ).rows;
    const before = await stored();
    try {
      const list = await render(<SavedMemoryBrowser />);
      const row = await screen.findByTestId(`saved-memory-entry-${file.id}`);
      expect(row).toHaveTextContent(file.text.replace(/\s+/gu, ' ').trim(), {
        exact: false,
      });
      expect(row).toHaveTextContent('AI가 재사용하지 않아요', { exact: false });
      expect(screen.queryByText(placeholder)).toBeNull();
      await list.unmount();

      const detail = await render(<SavedMemoryDetail memoryId={file.id} />);
      expect(
        (await screen.findByTestId('saved-memory-verbatim')).props.children,
      ).toBe(file.text);
      expect(
        screen.getByText(t('savedMemory.historicalSnapshot')),
      ).toBeTruthy();
      expect(screen.queryByText(placeholder)).toBeNull();
      expect(Boolean(screen.queryByText(t('savedMemory.reviewAgain')))).toBe(
        file.reviewAgain,
      );
      await detail.unmount();
      // Showing the text runs no model and rewrites no memory.
      expect(createAgentMemory).not.toHaveBeenCalled();
      expect(await stored()).toEqual(before);
    } finally {
      file.close();
    }
  },
);
