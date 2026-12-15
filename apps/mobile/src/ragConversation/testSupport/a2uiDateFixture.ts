import { conversationA2UICatalog } from '../conversationA2UI';
import type { ragConversationTask } from '../task';
import { frame } from './a2uiLocalFormFixtures';

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = jest.requireActual('react-native');
  return { __esModule: true, default: View };
});
export const answer = '읽기 쉬운 짧은 글로 시작해 봐요.';
export const input = {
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
export function proposal(changes: Record<string, unknown> = {}, seed?: object) {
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
