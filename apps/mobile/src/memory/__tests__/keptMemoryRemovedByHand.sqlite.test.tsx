import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { createRecordRepository } from '@orot/storage';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act, waitFor } from '@testing-library/react-native';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { shownChangeLines } from '../../ragConversation/testSupport/shownChangeLines';
import { subscribeSavedBookmarkVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { recordConversationChange } from '../../storage/conversationChanges';
import { readSavedBookmarkStamps } from '../../storage/savedBookmarkIncarnations';
import {
  isCurrentLocalAgentMemoryDatabase,
  isCurrentLocalRecordRepository,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { everySavedMemoryKind } from '../testSupport/everySavedMemoryKind';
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

const bookmarkKinds = [
  'conversation_answer',
  'daily',
  'health_summary',
  'health_summary_section',
  'disease_possibilities',
  'conversation_disease_possibilities',
  'visit_questions',
] as const;

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  'the mounted conversation behind Memory updates every bookmark line for stored answers from %s',
  async providerId => {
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
      for (const kind of bookmarkKinds) {
        const row =
          kind === 'conversation_answer'
            ? items
                .filter(isConversationAnswerMemory)
                .find(item => item.artifactId === 'answer-turn')!
            : items
                .filter(isGeneratedReportMemory)
                .find(item => (item.reportKind ?? 'daily') === kind)!;
        const stamp = (await readSavedBookmarkStamps(database)).find(
          item => item.kind === kind && item.id === row.artifactId,
        );
        expect(stamp).toBeDefined();
        const requestId = `saved-${kind}`;
        const sessionId = 'selected';
        await fixture.storage.append({
          id: requestId,
          sessionId,
          createdAt: '2035-01-01T00:00:00.000Z',
          question: 'Keep the previous result.',
          answer: 'Synthetic save reply.',
          providerId,
          modelId: 'synthetic-model',
          status: 'complete',
          sources: [],
        });
        await recordConversationChange(
          database,
          { requestId, sessionId },
          { item: 'memory', action: 'save' },
          { id: row.id, kind: 'bookmark' },
        );
        const conversation = await shownChangeLines(
          database,
          [requestId],
          jest.fn(),
        );
        const receipt = jest.fn();
        const stop = subscribeSavedBookmarkVisibility(
          database,
          () => true,
          receipt,
          receipt,
        );
        try {
          expect(conversation.lines()).toEqual([
            '기억에 저장했어요 | 보기 | 실행 취소',
          ]);
          // No reopening or app-state event can hide a missed commit notification.
          await act(async () => {
            expect(
              await removeSavedMemory(savedMemoryRemovalTarget(row), {
                current: () => true,
                confirm: async () => true,
              }),
            ).toBe('removed');
          });
          expect(receipt.mock.calls).toEqual([[{ removed: stamp }]]);
          await waitFor(() =>
            expect(conversation.lines()).toEqual(['기억에 저장했어요']),
          );
        } finally {
          stop();
          await conversation.close();
        }
      }
    } finally {
      fixture.close();
    }
  },
);
