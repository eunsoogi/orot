import {
  conversationTableHashes,
  minute,
  saveTurn,
  signal,
} from '../../../storage/testSupport/joinedConversationFixture';
import { conversationJoinedHistoryOption } from '../conversationJoinedHistoryOption';
import {
  card,
  read,
  withFixture,
  type Fixture,
} from '../testSupport/joinedHistoryFixture';

test('a stopped question, tool activity alone and retired treatment results are not shown and stay stored', () =>
  withFixture(async f => {
    await saveTurn(f.storage, 'selected', 'shown', minute(1));
    await saveTurn(f.storage, 'selected', 'stopped', minute(2), 'cancelled');
    await f.database.execute(
      "INSERT INTO conversation_tool_events VALUES ('selected', 'tool-only', ?, 'run', 'call', '{}')",
      [minute(3)],
    );
    await f.database.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('treated', 'selected', ?, '{"treatmentContext":{}}')`,
      [minute(4)],
    );
    await card(f, 'treatment:treated', {
      kind: 'treatment',
      artifactId: 'treated',
    });
    await card(f, 'renamed', { kind: 'treatment', artifactId: 'treated' });
    const before = await conversationTableHashes(f.database);
    const { entries, nextCursor } = await read(f);
    expect(entries.map(entry => entry.kind === 'turn' && entry.row.id)).toEqual(
      ['shown'],
    );
    expect(nextCursor).toBeNull();
    expect(await conversationTableHashes(f.database)).toEqual(before);
  }));

test('a row that changes while its page is read fails the page instead of mixing two states', () =>
  withFixture(async f => {
    await saveTurn(f.storage, 'selected', 'kept', minute(1));
    await saveTurn(f.storage, 'selected', 'removed', minute(2));
    const storage: Fixture['storage'] = {
      ...f.storage,
      async readSessionPresentationMany(...args) {
        const rows = await f.storage.readSessionPresentationMany(...args);
        await f.database.execute(
          "INSERT INTO conversation_deleted_artifacts (id) VALUES ('removed')",
        );
        return rows;
      },
    };
    await expect(
      conversationJoinedHistoryOption(async () => storage)(signal),
    ).rejects.toThrow('Conversation content changed during restoration.');
    // A row the person deleted leaves no mark.
    expect((await read(f)).entries).toHaveLength(1);
  }));
