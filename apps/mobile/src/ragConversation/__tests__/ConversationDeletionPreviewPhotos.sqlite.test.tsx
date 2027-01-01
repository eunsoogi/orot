import { Alert, Pressable } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ConversationDeletionHost } from '../ConversationDeletionHost';
import { useConversationDeletionHandlers } from '../ConversationDeletionContext';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import * as cleanup from '../../medicalDocuments/discardConfirmedConversationPhoto';

declare const require: (specifier: string) => unknown;
const { existsSync, unlinkSync, writeFileSync } = require('node:fs') as {
  existsSync(path: string): boolean;
  unlinkSync(path: string): void;
  writeFileSync(path: string, content: string): void;
};
function Trigger() {
  const handlers = useConversationDeletionHandlers();
  return (
    <Pressable
      testID="delete-session"
      onPress={() => handlers?.onRequestDeleteSession?.('owned')}
    />
  );
}

test('whole-session confirmation settles its exclusive request photo before dismissal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-preview-delete-'));
  const path = join(root, 'archive.sqlite');
  const connection = openSqliteTestDatabase(path);
  const db = connection.database;
  const storage = createConversationArtifactStorage(db);
  const id = '12345678-1234-4234-8234-123456789ab1';
  const photo = join(root, id + '.jpg');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const discarded = jest
    .spyOn(cleanup, 'discardConfirmedConversationPhoto')
    .mockImplementation(async source => {
      expect(source).toBe(id);
      if (existsSync(photo)) unlinkSync(photo);
      return true;
    });
  try {
    await prepareBorrowedDatabase(db);
    await storage.createSession('owned', await storage.currentGeneration());
    await db.execute(
      "INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status) VALUES ('turn','owned',0,'','2026-11-01','interrupted')",
    );
    await db.execute(
      "INSERT INTO conversation_request_sources (request_id, source_id) VALUES ('turn',?)",
      [id],
    );
    writeFileSync(photo, 'photo');
    await render(
      <ConversationDeletionHost openDb={async () => db}>
        <Trigger />
      </ConversationDeletionHost>,
    );
    await fireEvent.press(screen.getByTestId('delete-session'));
    await fireEvent.press(
      await screen.findByTestId('conversation-session-delete-confirm'),
    );
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.());
    await waitFor(() =>
      expect(
        screen.queryByTestId('conversation-session-delete-preview'),
      ).toBeNull(),
    );
    expect(await storage.activeSessionVersion('owned')).toBeNull();
    expect(discarded).toHaveBeenCalledTimes(1);
    expect(existsSync(photo)).toBe(false);
    expect(await storage.pendingHiddenSessionPhotoCleanup()).toEqual([]);
  } finally {
    discarded.mockRestore();
    alert.mockRestore();
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});
