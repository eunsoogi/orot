/** Rows of one stored conversation, written by the calls the app uses, and the
 * reader that shows them together with every other conversation. */
import { admitConversationA2UIPresentation } from '../../../ragConversation/conversationA2UIPresentation';
import { conversationA2UICatalog } from '../../../ragConversation/conversationA2UI';
import { storeConversationA2UILayout } from '../../../ragConversation/conversationA2UIArchive';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  minute,
  signal,
} from '../../../storage/testSupport/joinedConversationFixture';
import { conversationJoinedHistoryOption } from '../conversationJoinedHistoryOption';

export type Fixture = Awaited<ReturnType<typeof setup>>;
export const createdAt = minute(5);
/** Starts one question in the selected conversation. */
export const start = (f: Fixture, id: string) =>
  f.storage.startRequest({
    id,
    sessionId: 'selected',
    sessionVersion: 0,
    question: 'Synthetic question',
    createdAt,
  });
/** Writes one task card into the selected conversation. */
export const card = (
  f: Fixture,
  id: string,
  task: Parameters<Fixture['storage']['writeTaskCard']>[0]['task'],
  more = {},
) =>
  f.storage.writeTaskCard({
    sessionId: 'selected',
    sessionVersion: 0,
    id,
    createdAt,
    expectedRevision: null,
    task,
    ...more,
  });

export async function withFixture(run: (f: Fixture) => Promise<void>) {
  const f = await setup();
  try {
    await run(f);
  } finally {
    f.close();
  }
}
/** Reads the newest page across all conversations. */
export const read = (f: Fixture) =>
  conversationJoinedHistoryOption(async () => f.storage)(signal);

export const answerText =
  'Synthetic first paragraph.\n\nSynthetic second paragraph.';
/** The layout the app keeps for `answerText`. */
export function savedLayout() {
  const text = (id: string, value: string) => ({
    id,
    component: 'Text',
    text: value,
  });
  const root = admitConversationA2UIPresentation(
    JSON.stringify({
      version: '1.0',
      createSurface: {
        surfaceId: 'orot:response:draft',
        catalogId: conversationA2UICatalog,
        components: [
          { id: 'root', component: 'Column', children: ['first', 'second'] },
          text('first', 'Synthetic first paragraph.'),
          text('second', 'Synthetic second paragraph.'),
        ],
      },
    }),
    answerText,
  );
  return storeConversationA2UILayout(root!, answerText)!;
}
