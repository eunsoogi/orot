import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationA2UISurface } from '../ConversationA2UISurface';
import { conversationA2UICatalog } from '../conversationA2UI';
import { storeConversationA2UILayout } from '../conversationA2UIArchive';
import { localA2UIDraftResetAction } from '../conversationA2UILocalDraft';
import { ConversationA2UILocalDraftOwner } from '../conversationA2UILocalDraftOwner';
import { restoreConversationTask } from '../conversationTaskVersions';
import { ragConversationTask } from '../task';
import { frame } from '../testSupport/a2uiLocalFormFixtures';

const answer =
  '준비\n시간을 조절해요.\n참고\n원하면 처음부터 시작해요.\n선택 초기화';
const input = {
  request: '가상 독서 계획을 두 탭으로 나눠 줘.',
  context: [],
  evidence: { items: [], coverage: [], conflicts: [] },
} as Parameters<typeof ragConversationTask.validateResult>[1];
const proposal = {
  answerKind: 'conversation',
  answer,
  a2uiFrames: [
    frame('createSurface', {
      catalogId: conversationA2UICatalog,
      components: [
        {
          id: 'root',
          component: 'Tabs',
          tabs: [
            { title: '준비', child: 'prep' },
            { title: '참고', child: 'reference' },
          ],
        },
        { id: 'prep', component: 'Column', children: ['intro', 'slider'] },
        { id: 'intro', component: 'Text', text: '시간을 조절해요.' },
        {
          id: 'slider',
          component: 'Slider',
          label: '독서 시간',
          min: 0,
          max: 10,
          steps: 10,
          value: { '@path': '/local/reading' },
        },
        { id: 'reference', component: 'Column', children: ['blurb', 'reset'] },
        {
          id: 'blurb',
          component: 'Text',
          text: '원하면 처음부터 시작해요.',
        },
        {
          id: 'reset',
          component: 'Button',
          child: 'resetLabel',
          action: { event: { name: localA2UIDraftResetAction, context: {} } },
        },
        { id: 'resetLabel', component: 'Text', text: '선택 초기화' },
      ],
    }),
  ],
};

test.each([true, false])(
  'a tab slider retains only the current owned reply and never after Reset: %s',
  async current => {
    const task = current
      ? ragConversationTask
      : restoreConversationTask({
          taskType: ragConversationTask.taskType,
          taskVersion: '68',
        });
    const accepted = task?.validateResult(proposal, input);
    if (accepted?.status !== 'valid' || !accepted.value.a2uiPresentation)
      throw new Error('Expected accepted local tabs');
    const root = accepted.value.a2uiPresentation;
    let active = true;
    const listeners = new Set<() => void>();
    const notify = () => listeners.forEach(listener => listener());
    const view = await render(
      <ConversationA2UILocalDraftOwner.Provider
        value={{
          surface: target =>
            active && target === root ? 'synthetic:slider-tabs' : undefined,
          subscribe(listener) {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
        }}
      >
        <ConversationA2UISurface root={root} />
      </ConversationA2UILocalDraftOwner.Provider>,
    );
    const slider = () => screen.getByRole('adjustable', { name: '독서 시간' });
    const thumb = () =>
      screen.getByTestId('app-slider-thumb', { includeHiddenElements: true });
    const tab = (name: string) =>
      fireEvent.press(screen.getByRole('tab', { name }));
    const value = (now: number) =>
      expect(slider()).toHaveProp('accessibilityValue', {
        min: 0,
        max: 10,
        now,
        text: String(now),
      });
    const stale: unknown = thumb().props.onRangeChange;
    if (typeof stale !== 'function')
      throw new Error('Expected native callback');
    await fireEvent(thumb(), 'rangeChange', { nativeEvent: { position: 4 } });
    await tab('참고');
    expect(screen.queryByRole('adjustable')).toBeNull();
    await act(() => stale({ nativeEvent: { position: 9 } }));
    await tab('준비');
    value(current ? 4 : 0);
    await fireEvent(thumb(), 'rangeChange', { nativeEvent: { position: 5 } });
    await tab('참고');
    await fireEvent.press(screen.getByRole('button', { name: '선택 초기화' }));
    await act(() => stale({ nativeEvent: { position: 9 } }));
    await tab('준비');
    value(0);
    const retired: unknown = thumb().props.onRangeChange;
    if (typeof retired !== 'function')
      throw new Error('Expected native callback');
    await fireEvent(thumb(), 'rangeChange', { nativeEvent: { position: 6 } });
    if (current) {
      await act(() => {
        active = false;
        notify();
        active = true;
        notify();
        retired({ nativeEvent: { position: 7 } });
      });
    } else {
      await act(() => {
        active = false;
        notify();
      });
      expect(screen.queryByRole('adjustable')).toBeNull();
      await act(() => {
        active = true;
        notify();
        retired({ nativeEvent: { position: 7 } });
      });
    }
    value(0);
    expect(storeConversationA2UILayout(root, answer)).toBeUndefined();
    await view.unmount();
  },
);
