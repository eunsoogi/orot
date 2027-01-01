import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { act, screen, waitFor, within } from '@testing-library/react-native';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { apiKeyModels } from '../testSupport/apiKeyModelSend';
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
const notes = names.map(name => `저는 ${name}에 알레르기가 있어요.`);
const providers = [
  APPLE_PROVIDER_ID,
  APPLE_PCC_PROVIDER_ID,
  'chatgpt-plan:synthetic',
  ...apiKeyModels,
];
const reply = '요청하신 내용을 확인했어요.';

test.each(providers)(
  '%s keeps the reply and removes the first eight of ten requested memories',
  async provider => {
    let proposals: readonly ProposedChangeFields[] = [];
    const f = await tellInApp(provider, {
      model: { changes: () => proposals, reply },
    });
    const tell = async (
      message: string,
      next: readonly ProposedChangeFields[],
    ) => {
      proposals = next;
      await f.tell(message);
    };
    try {
      for (const chunk of [notes.slice(0, 5), notes.slice(5)]) {
        await tell(
          chunk.join(' '),
          chunk.map(note => savedWords(note)),
        );
      }
      expect(await f.savedNotes()).toHaveLength(10);
      const request = '기억 전부 지워 줘.';
      await tell(request, notes.map(forget));
      expect(await f.savedNotes()).toEqual(
        expect.arrayContaining(notes.slice(8)),
      );
      expect(await f.savedNotes()).toHaveLength(2);
      expect(f.session().messages.at(-1)?.content).toContain(reply);
      const showsNotice = () => {
        expect(screen.getAllByText(words)).toHaveLength(1);
        const notice = screen.getAllByTestId('conversation-change').at(-1)!;
        expect(within(notice).getByText(words)).toBeTruthy();
        expect(within(notice).queryAllByRole('button')).toHaveLength(0);
        expect(
          f.lines().filter(line => line.startsWith('기억을 삭제했어요')),
        ).toHaveLength(8);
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

test.each([
  ...providers.map(provider => [provider, 10] as const),
  [APPLE_PROVIDER_ID, 8] as const,
])(
  '%s keeps eight of %d facts from one statement and tells the person about the limit',
  async (provider, count) => {
    const clauses = notes.slice(0, count).map(note => note.slice(0, -1));
    const f = await tellInApp(provider, {
      model: {
        changes: clauses.map((clause, index) =>
          savedWords(clause, notes[index]!),
        ),
        reply,
      },
    });
    try {
      await f.tell(clauses.join(', ') + '.');
      expect(f.session().messages.at(-1)?.content).toContain(reply);
      expect(await f.savedNotes()).toEqual(
        expect.arrayContaining(notes.slice(0, 8)),
      );
      expect(await f.savedNotes()).toHaveLength(8);
      expect(f.lines()).toEqual([
        ...Array.from(
          { length: 8 },
          () => '기억에 저장했어요 | 보기 | 실행 취소',
        ),
        words,
      ]);
    } finally {
      await f.close();
    }
  },
  45000,
);
