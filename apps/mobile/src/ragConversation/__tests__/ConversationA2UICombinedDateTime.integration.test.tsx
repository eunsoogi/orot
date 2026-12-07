import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationMessageText } from '../ConversationMessageText';
import { ConversationA2UILocalDraftOwner } from '../conversationA2UILocalDraftOwner';
import { conversationA2UICatalog } from '../conversationA2UI';
import { ragConversationTask } from '../task';
import { restoreConversationTask } from '../conversationTaskVersions';
import { storeConversationA2UILayout } from '../conversationA2UIArchive';
import { frame } from '../testSupport/a2uiLocalFormFixtures';

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = jest.requireActual('react-native');
  return { __esModule: true, default: View };
});
const answer = '읽기 쉬운 짧은 글로 시작해 봐요.';
const input = {
  request: '가상의 독서 주간을 보기 좋게 정리해 줘.',
  context: [],
  evidence: { items: [], coverage: [], conflicts: [] },
} as Parameters<typeof ragConversationTask.validateResult>[1];
const date = {
  id: 'date',
  component: 'DateTimeInput',
  label: '독서할 날',
  enableDate: true,
  min: '2035-06-01',
  max: '2035-06-07',
  value: { '@path': '/form/reading/day' },
};
function proposal(changes: Record<string, unknown> = {}, seed?: object) {
  return {
    answerKind: 'conversation',
    answer,
    a2uiFrames: [
      frame('createSurface', {
        catalogId: conversationA2UICatalog,
        components: [
          { id: 'root', component: 'Card', child: 'group' },
          { id: 'group', component: 'Column', children: ['date', 'prose'] },
          { id: 'prose', component: 'Text', text: answer },
          { ...date, ...changes },
        ],
      }),
      ...(seed ? [frame('updateDataModel', seed)] : []),
    ],
  };
}

const combined = {
  label: '가상 독서 날짜와 시간',
  enableDate: true,
  enableTime: true,
  min: '2035-06-01T10:00:00+09:00',
  max: '2035-06-07T01:00:00Z',
};

const two = (part: number) => String(part).padStart(2, '0');
const localDay = (instant: Date) =>
  `${instant.getFullYear()}-${two(instant.getMonth() + 1)}-${two(instant.getDate())}`;

test('the current ordinary response edits the day in the shared sheet and the time in the wheel within exact instant bounds and owner retirement', async () => {
  const result = ragConversationTask.validateResult(proposal(combined), input);
  if (result.status !== 'valid' || !result.value.a2uiPresentation)
    throw new Error('Expected admitted combined DateTimeInput');
  const root = result.value.a2uiPresentation;
  let active = true;
  let notify: (() => void) | undefined;
  const ui = await render(
    <ConversationA2UILocalDraftOwner.Provider
      value={{
        surface: node =>
          active && node === root ? 'synthetic:combined' : undefined,
        subscribe(listener) {
          notify = listener;
          return () => {
            notify = undefined;
          };
        },
      }}
    >
      <ConversationMessageText
        content={answer}
        user={false}
        verifiedA2UI={root}
      />
    </ConversationA2UILocalDraftOwner.Provider>,
  );
  const opener = () =>
    screen.getAllByRole('button', { name: /가상 독서 날짜와 시간, / })[0]!;
  const wheel = () =>
    screen.getByTestId('conversation-a2ui-local-datetime-time-picker');
  const day = () => screen.getByTestId('conversation-a2ui-local-datetime-date');
  const sheet = () =>
    screen.getByTestId('date-selection-sheet-anchor', {
      includeHiddenElements: true,
    });
  const confirm = () =>
    screen.getByRole('button', { name: '이 날짜와 시간 선택' });
  const min = new Date('2035-06-01T01:00:00Z');
  const max = new Date(combined.max);
  const value = new Date('2035-06-04T23:42:00Z');
  try {
    expect(opener()).toHaveTextContent('날짜와 시간 선택');
    await fireEvent.press(opener());
    expect(wheel()).toHaveProp('mode', 'time');
    expect(wheel()).toHaveProp('locale', 'ko-KR');
    expect(wheel()).toHaveProp('minimumDate', min);
    expect(wheel()).toHaveProp('maximumDate', max);
    expect(wheel()).toHaveProp('value', min);
    await fireEvent(wheel(), 'valueChange', {}, value);
    expect(opener()).toHaveTextContent('날짜와 시간 선택');
    await fireEvent(
      wheel(),
      'valueChange',
      {},
      new Date('2035-06-07T01:01:00Z'),
    );
    expect(wheel()).toHaveProp('value', value);
    await fireEvent.press(day());
    expect(sheet().props.request).toMatchObject({
      date: '',
      initial: localDay(value),
      minimum: localDay(min),
      maximum: localDay(max),
      title: '가상 독서 날짜와 시간',
      locale: 'ko-KR',
    });
    // Cancel keeps the draft; Done moves only the local day and keeps the wall-clock time.
    await fireEvent(sheet(), 'result', { nativeEvent: {} });
    expect(wheel()).toHaveProp('value', value);
    const moved = new Date(value);
    moved.setDate(moved.getDate() - 1);
    await fireEvent.press(day());
    await fireEvent(sheet(), 'result', {
      nativeEvent: { date: localDay(moved) },
    });
    expect(wheel()).toHaveProp('value', moved);
    const late: unknown = wheel().props.onValueChange;
    if (typeof late !== 'function')
      throw new Error('Missing picker event handler');
    await fireEvent.press(confirm());
    expect(opener()).toHaveTextContent(
      moved.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    );
    await fireEvent.press(opener());
    await act(() => late({}, new Date(combined.max)));
    expect(wheel()).toHaveProp('value', moved);
    expect(storeConversationA2UILayout(root, answer)).toBeUndefined();
    expect(result.value.answer).toBe(answer);
    await act(() => {
      active = false;
      notify?.();
      late({}, new Date(combined.max));
    });
    expect(
      screen.queryByTestId('conversation-a2ui-local-datetime-time-picker'),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: /가상 독서 날짜와 시간/ }),
    ).toBeNull();
    await act(() => {
      active = true;
      notify?.();
    });
    expect(opener()).toHaveTextContent('날짜와 시간 선택');
  } finally {
    await ui.unmount();
  }
});

test('combined date-time is optional and never upgrades the stored v64 contract', () => {
  const old = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '64',
  });
  const fallback = {
    status: 'valid',
    value: { answerKind: 'conversation', answer },
  };
  expect(old?.taskVersion).toBe('64');
  expect(old?.validateResult(proposal(combined), input)).toEqual(fallback);
  expect(
    ragConversationTask.validateResult(
      proposal({ ...combined, min: undefined, max: undefined }),
      input,
    ),
  ).toMatchObject({
    status: 'valid',
    value: { a2uiPresentation: expect.anything() },
  });
  for (const request of [
    proposal({ ...combined, min: '2035-02-29T12:00:00Z' }),
    proposal({ ...combined, min: '2035-06-01T12:00:00' }),
    proposal({ ...combined, max: '2035-06-01T09:59:59+09:00' }),
    proposal({ ...combined, max: { '@path': '/form/current' } }),
    proposal({ ...combined, action: { event: { name: 'schedule' } } }),
    proposal({ ...combined, value: '2035-06-04T10:00:00Z' }),
    proposal(combined, {
      path: '/form/reading',
      value: { day: '2035-06-04T10:00:00Z' },
    }),
  ])
    expect(ragConversationTask.validateResult(request, input)).toEqual(
      fallback,
    );
});
