import { render, screen } from '@testing-library/react-native';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { conversationMessageTimestamp } from '../conversationMessageTimestamp';

const submittedAt = '2026-10-01T10:00:00.000Z';
const answerAt = '2026-10-01T10:01:00.000Z';
const id = 'photo-reply:' + '1'.repeat(32);
const legacyId = 'photo-reply:' + '2'.repeat(32);
const oldWriterId = 'photo-reply:' + '3'.repeat(32);

test('photo timestamps survive SQLite reopen and old writer leaves submission unknown', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-photo-time-'));
  const path = join(root, 'records.sqlite');
  let connection = openSqliteTestDatabase(path);
  try {
    await runMigrations(connection.database);
    // Start with the pre-migration photo table to exercise the additive upgrade.
    await connection.database
      .execute(`CREATE TABLE conversation_direct_photo_replies (
      id TEXT NOT NULL PRIMARY KEY, session_id TEXT NOT NULL, created_at TEXT NOT NULL,
      reply_text TEXT NOT NULL, authored_caption TEXT)`);
    await connection.database.execute(
      'INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, ?, ?, ?)',
      [legacyId, 'owned', answerAt, 'Legacy synthetic answer'],
    );
    let storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('owned', await storage.currentGeneration());
    await storage.writeDirectPhotoReply(
      'owned',
      0,
      { id, submittedAt, createdAt: answerAt, text: 'Synthetic answer' },
      () => true,
    );
    // This insertion represents an older or independent writer that omits the additive field.
    await connection.database.execute(
      'INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, ?, ?, ?)',
      [oldWriterId, 'owned', answerAt, 'Old writer synthetic answer'],
    );
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
    const stored = await connection.database.execute(
      'SELECT id, submitted_at FROM conversation_direct_photo_replies ORDER BY id',
    );
    expect(stored.rows).toEqual([
      { id, submitted_at: submittedAt },
      { id: legacyId, submitted_at: null },
      { id: oldWriterId, submitted_at: null },
    ]);
    const page = await conversationSavedHistoryDisplayOption(
      async () => storage,
    )('owned', 0, new AbortController().signal);
    const row = page.rows.find(item => item.id === id)!;
    const legacy = page.rows.find(item => item.id === legacyId)!;
    expect(row).toMatchObject({
      delivery: { submittedAt },
      answerCreatedAt: answerAt,
    });
    expect(legacy).not.toHaveProperty('delivery');
    const messages = savedHistoryTranscript(
      [{ row, questionId: -1, answerId: -2 }],
      [],
    );
    await render(
      <ConversationTranscriptMessages
        messages={messages}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
      />,
    );
    expect(
      screen.getByTestId('conversation-message-receipt').props
        .accessibilityLabel,
    ).toContain(conversationMessageTimestamp(submittedAt));
    expect(
      screen.getByTestId('conversation-answer-timestamp').props
        .accessibilityLabel,
    ).toBe(conversationMessageTimestamp(answerAt));
  } finally {
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});
