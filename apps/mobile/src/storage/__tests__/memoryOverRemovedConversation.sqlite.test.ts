import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import type { Results } from '../../agent/visitQuestions/testSupport/refusedReferences';
import { withReviewOverResults } from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { setupConversationHistoryReceipts } from '../conversationHistoryReceipts';
import {
  closedToEachUse,
  storeAnswersOver,
} from '../testSupport/closedMemoryReaders';
import { launch } from '../testSupport/deletedMemoryText';
import { storeSource, type Marked } from '../testSupport/markedSources';
import { insertMemory, memoryOver } from '../testSupport/memoriesOverSources';

const conversationKinds = [
  ...['manual_history', 'conversation_user_statement', 'conversation_photo'],
  ...['generated_conversation', 'generated_research'],
];

type Removal = (f: Results, session: string) => Promise<unknown>;
/** Every way in which the app takes a Conversation away. */
const removals: Readonly<Record<string, Removal>> = {
  'the person deletes it and can undo that': (f, id) =>
    f.storage.hideSession(id, 0),
  'the person deletes it and undoes that': async (f, id) => {
    const hidden = await f.storage.hideSession(id, 0);
    await f.storage.undoHiddenSession(id, hidden!);
  },
  'the time to undo ends': async (f, id) => {
    const hidden = await f.storage.hideSession(id, 0);
    await f.storage.finalizeHiddenSession(id, hidden!);
  },
  'it is deleted for good at once': (f, id) => f.storage.deleteSession(id),
};

const linked = (kind: string) =>
  kind.startsWith('generated_') ? `generated-artifact:${kind}:` : '';

test.each(Object.entries(removals))(
  'a memory over what a Conversation holds is out of every use at once when %s',
  (_name, removeConversation) =>
    withReviewOverResults(async (s, f) => {
      await s.database.transaction(setupConversationHistoryReceipts);
      await launch(s.database);
      const held: Marked[] = [];
      for (const kind of conversationKinds)
        for (const place of ['removed', 'kept'])
          held.push(await storeSource(f, kind, `${place}-${kind}`, true));
      const name = ({ session }: Marked) => session.replace('session-', '');
      for (const source of held)
        await insertMemory(
          s.database,
          memoryOver(name(source), [
            { id: `${linked(source.kind)}${source.id}` },
          ]),
        );
      const ids = held.map(name);
      const removed = ids.filter(id => id.startsWith('removed-'));
      await storeAnswersOver(s, ids);
      for (const id of removed) await removeConversation(f, `session-${id}`);
      const uses = await closedToEachUse(s, ids);
      expect(uses).toEqual(
        Object.fromEntries(
          Object.keys(uses).map(use => [use, new Set(removed)]),
        ),
      );
    }),
);

test('a note loses its source with the message that asked for it', () =>
  withReviewOverResults(async (s, f) => {
    await s.database.transaction(setupConversationHistoryReceipts);
    await launch(s.database);
    const ids = ['removed', 'kept'];
    for (const id of ids) {
      const note = await storeSource(f, 'manual_history', id, true);
      await insertMemory(s.database, memoryOver(id, [{ id: note.id }]));
      await s.database.execute(
        `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
          VALUES (?, ?, '2026-10-01T00:00:00.000Z', '{}')`,
        [id, note.session],
      );
    }
    await storeAnswersOver(s, ids);
    await s.database.execute(
      "DELETE FROM conversation_artifacts WHERE id = 'removed'",
    );
    for (const out of Object.values(await closedToEachUse(s, ids)))
      expect(out).toEqual(new Set(['removed']));
  }));
