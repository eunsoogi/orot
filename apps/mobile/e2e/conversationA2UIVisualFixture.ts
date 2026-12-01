import { conversationA2UICatalog } from '../src/ragConversation/conversationA2UI';
import { acceptConversationA2UIFrameSequence } from '../src/ragConversation/conversationA2UIFrameSequence';

/** A local, validated final answer for native accessibility observation. */
export function syntheticA2UIReply() {
  const answer = '합성 첫 번째 문장\n합성 두 번째 문장';
  const frame = JSON.stringify({
    version: '1.0',
    createSurface: {
      catalogId: conversationA2UICatalog,
      surfaceId: 'orot:response:draft',
      components: [
        { id: 'root', component: 'Card', child: 'lines' },
        { id: 'lines', component: 'Column', children: ['first', 'second'] },
        { id: 'first', component: 'Text', text: '합성 첫 번째 문장' },
        { id: 'second', component: 'Text', text: '합성 두 번째 문장' },
      ],
    },
  });
  const a2uiPresentation = acceptConversationA2UIFrameSequence([frame], answer);
  if (!a2uiPresentation) throw new Error('Invalid synthetic A2UI fixture.');
  return { status: 'answer' as const, answer, citations: [], a2uiPresentation };
}
