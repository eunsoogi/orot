import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { act, screen, waitFor, within } from '@testing-library/react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { tellInApp } from '../testSupport/tellInApp';

const words =
  '한 번에 8개까지 바꿀 수 있어요. 남은 것이 있으면 다시 말해 주세요.';
const names = [
  '멜론',
  '수박',
  '자몽',
  '바나나',
  '파인애플',
  '체리',
  '블루베리',
  '포도',
  '딸기',
  '자두',
];
const forget = (target: string): ProposedChangeFields => ({
  action: 'forget',
  item: 'memory',
  target,
  from: '',
  text: '',
});

test.each([APPLE_PROVIDER_ID, 'anthropic-api'])(
  '%s shows one action-free limit row even after reopening the conversation',
  async provider => {
    let proposals: readonly ProposedChangeFields[] = [];
    const f = await tellInApp(provider, {
      model: { changes: () => proposals },
    });
    const tell = async (
      message: string,
      next: readonly ProposedChangeFields[],
    ) => {
      proposals = next;
      await f.tell(message);
    };
    try {
      const notes = names.map(name => `저는 ${name}에 알레르기가 있어요.`);
      for (const chunk of [notes.slice(0, 5), notes.slice(5)]) {
        await tell(
          chunk.join(' '),
          chunk.map(note => savedWords(note)),
        );
      }
      expect(await f.savedNotes()).toHaveLength(10);
      const request = '기억 전부 지워 줘.';
      await tell(request, notes.slice(0, 8).map(forget));
      expect(await f.savedNotes()).toHaveLength(2);
      const showsNotice = () => {
        expect(screen.getAllByText(words)).toHaveLength(1);
        const notice = screen.getAllByTestId('conversation-change').at(-1)!;
        expect(within(notice).getByText(words)).toBeTruthy();
        expect(within(notice).queryAllByRole('button')).toHaveLength(0);
      };
      showsNotice();
      await act(() => f.openAnotherAndReturn());
      await waitFor(showsNotice);
      await tell(request, notes.slice(8).map(forget));
      expect(await f.savedNotes()).toHaveLength(0);
      expect(screen.getAllByText(words)).toHaveLength(1);
    } finally {
      await f.close();
    }
  },
  45000,
);
