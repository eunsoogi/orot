import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { tellInApp } from '../testSupport/tellInApp';

let proposed: readonly ProposedChangeFields[] = [];
let f: Awaited<ReturnType<typeof tellInApp>>;
afterEach(() => f.close());
const tell = (words: string, ...next: readonly ProposedChangeFields[]) => {
  proposed = next;
  return f.tell(words);
};

describe.each([
  [APPLE_PROVIDER_ID, 'typed', false],
  [APPLE_PROVIDER_ID, 'spoken', true],
  ['anthropic-api', 'typed', false],
  ['anthropic-api', 'spoken', true],
])('%s, %s', (provider, _, spoken) => {
  beforeEach(async () => {
    f = await tellInApp(provider, {
      spoken,
      model: { changes: () => proposed },
    });
  });

  test.each([
    ['illnesses', '간염이 있어요.', '간암이 있어요.'],
    ['medicines', '로수바스타틴을 먹어요.', '로바스타틴을 먹어요.'],
    ['units', '비타민 D 5mcg을 먹어요.', '비타민 D 5mg을 먹어요.'],
    ['dates', '4월 9일에 입원했어요.', '9월 4일에 입원했어요.'],
  ])('two %s are both kept, each as it was said', async (__, one, other) => {
    // The model shortens the first one well and mistakes the second for it.
    await tell(`저는 ${one}`, savedWords(one));
    await tell(`저는 ${other}`, savedWords(other, one));
    expect((await f.savedNotes()).sort()).toEqual(
      [one, `저는 ${other}`].sort(),
    );
    expect(f.lines()).toEqual([
      '기억에 저장했어요 | 보기 | 실행 취소',
      '기억에 저장했어요 | 보기 | 실행 취소',
    ]);
  });

  test('a removal or a correction of another illness leaves this one', async () => {
    const own = '저는 폐렴이 있었어요.';
    await tell(own, savedWords(own));
    const about = {
      item: 'memory',
      target: '폐렴',
      from: '',
      text: '',
    } as const;
    const unclear = '어느 것인지 알 수 없어 바꾸지 않았어요';
    await tell('폐암 기억 지워 줘.', { ...about, action: 'forget' });
    expect(f.lines().at(-1)).toBe(unclear);
    const fix = '폐암 기억을 폐결핵으로 고쳐 줘.';
    await tell(fix, {
      ...about,
      action: 'change',
      from: fix,
      text: '폐결핵이 있었어요.',
    });
    expect(f.lines().at(-1)).toBe(unclear);
    expect(await f.savedNotes()).toEqual([own]);
    await tell('폐렴 기억 지워 줘.', { ...about, action: 'forget' });
    expect(await f.savedNotes()).toEqual([]);
  });

  test('another name of the only illness that fits means it', async () => {
    const own = '저는 갑상선염이 있어요.';
    await tell(own, savedWords(own));
    await tell('하시모토 갑상선염 기억 지워 줘.', {
      action: 'forget',
      item: 'memory',
      target: '하시모토 갑상선염',
      from: '',
      text: '',
    });
    expect(f.lines().at(-1)).toBe(`기억을 삭제했어요 · ${own} | 실행 취소`);
    expect(await f.savedNotes()).toEqual([]);
  });

  test('a fact about a friend is kept only when the person asks for it', async () => {
    const own = '친구가 새우 알레르기가 있어.';
    await tell(own, savedWords(own));
    expect(await f.savedNotes()).toEqual([]);
    expect(f.lines()).toEqual([]);
    await tell(`${own} 기억해 줘`, savedWords(own, '새우 알레르기가 있어요.'));
    expect(await f.savedNotes()).toEqual([own]);
    expect(f.lines()).toEqual(['기억에 저장했어요 | 보기 | 실행 취소']);
  });
});
