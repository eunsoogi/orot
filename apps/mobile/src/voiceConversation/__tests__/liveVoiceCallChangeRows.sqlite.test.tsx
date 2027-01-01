import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Dimensions } from 'react-native';
import {
  layoutScreen,
  overlaps,
} from '../../layout/testSupport/measuredLayout';
import { applyConversationChanges } from '../../storage/conversationChanges';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  conversationChangeFixture,
  save,
} from '../../storage/testSupport/conversationChangeFixture';
import { liveModel } from '../../voiceSettings/liveVoicePreferences';
import { OpenChangedItemContext } from '../../ragConversation/ConversationChangeRows';
import { shownLines } from '../../ragConversation/testSupport/shownChangeLines';
import { settle } from '../../ragConversation/testSupport/leaveWhileRemembering';
import { callRequestId } from '../liveSaveAdmission';
import { RealtimeVoiceSurface } from '../RealtimeVoiceSurface';

const callId = 'synthetic-call';
const facts = [
  '저는 땅콩 알레르기가 있어요.',
  '저는 아침마다 혈압약 5mg을 먹어요.',
  '저는 천식을 앓고 있어요.',
  '아버지가 당뇨병을 앓으셨어요.',
  '저는 2019년에 맹장 수술을 받았어요.',
  '저는 저녁마다 산책을 해요.',
  '저는 우유를 싫어해요.',
  '저는 짧은 답변을 좋아해요.',
];
let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
const before = Dimensions.get('window');
beforeEach(async () => {
  f = await conversationChangeFixture();
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  await f.say('안녕하세요.');
});
afterEach(async () => {
  await act(() => Dimensions.set({ window: before, screen: before }));
  f.close();
});

/** The call keeps this many things, one after the other. */
async function keep(count: number) {
  for (const fact of facts.slice(0, count))
    await applyConversationChanges(
      f.database,
      {
        requestId: callRequestId(callId),
        sessionId: 'session',
        question: fact,
        call: { sessionVersion: 0, lines: [fact], current: () => true },
      },
      [save(fact, fact)],
    );
}

async function showCall(fontScale = 1, width = 393, height = 852) {
  const size = { width, height, fontScale, scale: 3 };
  await act(() => Dimensions.set({ window: size, screen: size }));
  await render(
    <OpenChangedItemContext.Provider value={jest.fn()}>
      <RealtimeVoiceSurface
        visible
        state={{
          phase: 'listening',
          identity: { sessionId: 1, providerId: 'fixture', turnId: callId },
        }}
        status="듣고 있어요. 말씀하세요."
        model={liveModel}
        transcripts={facts.map((text, index) => ({
          callId,
          itemId: String(index),
          role: index % 2 ? ('assistant' as const) : ('user' as const),
          text,
        }))}
        disabled={false}
        statusExternallyRendered={false}
        start={jest.fn()}
        stop={jest.fn()}
        mute={jest.fn()}
        resume={jest.fn()}
        onDismiss={jest.fn()}
      />
    </OpenChangedItemContext.Provider>,
  );
  await settle();
}

test.each(
  [
    ['a phone', 393, 852, 59, 34],
    ['a small phone', 375, 667, 20, 0],
    ['a narrow window', 466, 678, 55, 33],
    ['a short window', 466, 370, 32, 18],
    ['a short tablet window', 744, 420, 32, 18],
    ['a wide tablet window', 860, 440, 32, 18],
    ['a wider tablet window', 1000, 440, 32, 18],
  ].flatMap(frame => [1, 2, 3.1].map(scale => [...frame, scale] as const)),
)(
  'the captions, the lines and the buttons of a call fit %s (%s × %s, %s, %s) at text size %s',
  async (_, ...numbers) => {
    const [width, height, safeTop, safeBottom, fontScale] =
      numbers as number[] as [number, number, number, number, number];
    await showCall(fontScale, width, height);
    const measure = async () => {
      const lay = () =>
        layoutScreen({ width, height, fontScale, safeTop, safeBottom });
      const find = (nodes: ReturnType<typeof lay>, id: string) =>
        nodes.find(node => node.testID === id)!;
      // The screen hears its real sizes, as from the app, until it is at rest.
      for (const id of [
        'voice-call-screen',
        'voice-transcript-scroll',
        'voice-transcript-scroll',
      ])
        await fireEvent(screen.getByTestId(id), 'layout', {
          nativeEvent: { layout: find(lay(), id) },
        });
      const nodes = lay();
      return { nodes, at: (id: string) => find(nodes, id) };
    };
    const without = await measure();
    await act(() => keep(facts.length));
    await settle();
    const { nodes, at } = await measure();

    const captions = at('voice-transcript-viewport');
    const lines = at('conversation-changes-scroll');
    const shell = at('voice-call-screen');
    expect(lines.x + lines.width).toBeLessThanOrEqual(shell.x + shell.width);
    const alone = without.at('voice-transcript-viewport').height;
    const threeLines = 3 * 24 * Math.min(fontScale, 2) + 32;
    expect(captions.height).toBeGreaterThanOrEqual(Math.min(alone, threeLines));
    // One whole button is in sight, and every line is in what scrolls.
    expect(lines.height).toBeGreaterThanOrEqual(44);
    const rows = nodes.filter(node => node.testID === 'conversation-change');
    expect(rows).toHaveLength(facts.length);
    for (const row of rows) expect(row.parents).toContain(lines);

    const controls = ['voice-call-mute', 'voice-call-end'];
    for (const id of controls)
      expect(at(id)).toMatchObject({
        y: without.at(id).y,
        height: without.at(id).height,
      });
    const parts = [
      captions,
      lines,
      at('voice-call-status'),
      ...controls.map(at),
    ];
    const frame = ({ testID, y, height: tall }: (typeof parts)[number]) =>
      `${testID} ${y}+${tall}`;
    expect(
      parts.flatMap((part, index) =>
        parts
          .slice(index + 1)
          // The height of a text is rounded up to a whole pixel.
          .filter(other =>
            overlaps(part, { ...other, height: other.height - 1 }),
          )
          .map(other => [frame(part), frame(other)]),
      ),
    ).toEqual([]);
  },
);

test('a line on the call screen offers only the undo, and says what became of it', async () => {
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  await showCall();
  expect(screen.queryByTestId('conversation-changes-scroll')).toBeNull();
  await act(() => keep(1));
  await settle();
  expect(shownLines()).toEqual(['기억에 저장했어요 | 실행 취소']);
  expect(announce).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '실행 취소' }));
  await settle();
  expect(shownLines()).toEqual(['실행 취소했어요']);
  expect(await f.memories()).toEqual([]);
  expect(announce.mock.calls).toEqual([['실행 취소했어요']]);
  announce.mockRestore();
});
