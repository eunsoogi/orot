import { conversationA2UICatalog } from '../conversationA2UI';
import { ragConversationTask } from '../task';

test.each([
  ['photo', { photoAttachment: true }],
  ['selected recording', { suppressA2UIPresentation: true }],
  ['report', { intent: 'possibilities' }],
])('%s context cannot admit a proposed ordinary layout', (_name, context) => {
  const answer = 'Synthetic ordinary prose';
  const frame = JSON.stringify({
    version: '1.0',
    createSurface: {
      surfaceId: 'orot:response:draft',
      catalogId: conversationA2UICatalog,
      components: [{ id: 'root', component: 'Text', text: answer }],
    },
  });
  const input = {
    request: 'Synthetic request',
    context,
    evidence: { items: [], coverage: [], conflicts: [] },
  };
  expect(
    ragConversationTask.createResultSchema?.(input).properties,
  ).not.toHaveProperty('a2uiFrames');
  const result = ragConversationTask.validateResult(
    { answerKind: 'conversation', answer, a2uiFrames: [frame] },
    input,
  );
  expect(result.status).toBe('valid');
  if (result.status === 'valid') {
    expect(result.value.answer).toBe(answer);
    expect(result.value).not.toHaveProperty('a2uiPresentation');
  }
});
