import '../../../test-support/mocks/memoryDatabase';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { applyConversationChanges } from '../../storage/conversationChanges';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  conversationChangeFixture,
  save,
} from '../../storage/testSupport/conversationChangeFixture';
import { ConversationChangesProvider } from '../ConversationChangesProvider';
import { ConversationVoiceEndRow } from '../ConversationVoiceEndRow';

const marker = 'voice-end:synthetic-call';
const words = '저는 땅콩 알레르기가 있어요.';

test('the end marker of a call says what the call kept and takes it back', async () => {
  const f = await conversationChangeFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  try {
    await f.say('안녕하세요.');
    await applyConversationChanges(
      f.database,
      {
        requestId: marker,
        sessionId: 'session',
        question: words,
        call: { sessionVersion: 0, lines: [words], current: () => true },
      },
      [save(words, words)],
    );
    expect(await f.memories()).toEqual([words]);

    await render(
      <ConversationChangesProvider requestIds={[marker]}>
        <ConversationVoiceEndRow
          card={{
            id: marker,
            createdAt: '2026-11-22T00:00:00.000Z',
            revision: 0,
            task: { kind: 'voice_end', durationSeconds: 65 },
          }}
          focus={undefined}
          sessionId={undefined}
          onLayout={jest.fn()}
        />
      </ConversationChangesProvider>,
    );
    expect(await screen.findByText('기억에 저장했어요')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: '실행 취소' }));
    await waitFor(() =>
      expect(screen.getByText('실행 취소했어요')).toBeOnTheScreen(),
    );
    expect(await f.memories()).toEqual([]);
  } finally {
    f.close();
  }
});
