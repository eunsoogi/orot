import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { createRecordRepository } from '@orot/storage';
import { act, waitFor } from '@testing-library/react-native';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { shownChangeLines } from '../../ragConversation/testSupport/shownChangeLines';
import { recordConversationChange } from '../../storage/conversationChanges';
import {
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { everySavedMemoryKind } from '../testSupport/everySavedMemoryKind';
import { savedBookmarkId } from '../savedBookmarkIds';
import {
  removeSavedMemory,
  savedMemoryRemovalTarget,
} from '../savedMemoryRemovalCommand';
import {
  isConversationAnswerMemory,
  isGeneratedReportMemory,
  loadUnifiedLocalMemories,
} from '../unifiedSavedMemories';

jest.mock('../unifiedSavedMemories', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/unifiedSavedMemories',
  ),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/openSavedGeneratedReportReferences',
  ),
);

test.each(['answer', 'visit questions'])(
  'the open conversation updates its line when Memory removes kept %s',
  async kind => {
    installConsentFingerprint();
    const fixture = await everySavedMemoryKind();
    const { database } = fixture;
    try {
      await fixture.saveHistory();
      await fixture.saveLinks();
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
      jest
        .mocked(openLocalStorage)
        .mockResolvedValue(createRecordRepository(database));
      jest.mocked(isCurrentLocalRecordRepository).mockReturnValue(true);
      const items = await loadUnifiedLocalMemories();
      const row =
        kind === 'answer'
          ? items
              .filter(isConversationAnswerMemory)
              .find(item => item.artifactId === 'answer-turn')!
          : items
              .filter(isGeneratedReportMemory)
              .find(item => item.reportKind === 'visit_questions')!;
      const requestId = row.artifactId;
      const id =
        kind === 'answer' ? savedBookmarkId('answer', requestId) : row.id;
      await recordConversationChange(
        database,
        { requestId, sessionId: 'selected' },
        { item: 'memory', action: 'save' },
        { id, kind: 'bookmark' },
      );
      const conversation = await shownChangeLines(
        database,
        [requestId],
        jest.fn(),
      );
      try {
        expect(conversation.lines()).toEqual([
          '기억에 저장했어요 | 보기 | 실행 취소',
        ]);
        // Memory removes the exact link while the conversation stays mounted underneath.
        await act(async () => {
          expect(
            await removeSavedMemory(savedMemoryRemovalTarget(row), {
              current: () => true,
              confirm: async () => true,
            }),
          ).toBe('removed');
        });
        await waitFor(() =>
          expect(conversation.lines()).toEqual(['기억에 저장했어요']),
        );
      } finally {
        await conversation.close();
      }
    } finally {
      fixture.close();
    }
  },
);
