import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, AccessibilityInfo } from 'react-native';
import { photoFixtureFiles } from '../../storage/testSupport/ownedPhotoFixtureFiles';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { setupOwnedSentPhotoReceipts } from '../../storage/ownedSentPhotoReceipt';
import { conversationDirectPhotoPorts } from '../conversationDirectPhotoPorts';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { createProtectedColdPhotoDisplay } from '../createProtectedColdPhotoDisplay';
import {
  mockProtectedColdPhotoExecution,
  protectedColdPhotoFixture,
} from '../testSupport/protectedColdPhotoFixture';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const sessionId = 1;
const caption = 'Owned synthetic caption';
const imageID = 'conversation-sent-photo-image';
const fileId = '00000000-0000-4000-8000-000000000001';

test.each(['complete', 'lock', 'no-retention', 'delete'] as const)(
  'stock pending photo presentation and exact cold protected photo reach only eligible completion: %s',
  async mode => {
    const root = mkdtempSync(join(tmpdir(), 'orot-photo-cold-mount-'));
    const path = join(root, 'test.sqlite');
    const media = join(root, 'synthetic.jpg');
    const oldPhase = AppState.currentState;
    const motion = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    AppState.currentState = 'active';
    const native = mockProtectedColdPhotoExecution();
    let active:
      Awaited<ReturnType<typeof directPhotoComposerFixture>> | undefined;
    let archive: ReturnType<typeof openSqliteTestDatabase> | undefined;
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      active = await directPhotoComposerFixture({
        hold: true,
        retainAuthoredCaption: true,
        databasePath: path,
      });
      const entry = active;
      jest
        .mocked(conversationDirectPhotoPorts.pick)
        .mockResolvedValue(syntheticDirectJPEG);
      await setupOwnedSentPhotoReceipts(entry.database);
      view = await render(entry.view);
      await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        caption,
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      await waitFor(() => expect(entry.start).toHaveBeenCalledTimes(1));
      const pending = entry
        .session()
        .currentDisplayMessages?.find(row => row.deliveryPending);
      const id = pending?.directPhotoTurnId;
      if (!id)
        throw new Error('Missing the exact mounted submission identity.');
      expect(pending?.content).toBe(caption);
      expect(screen.getAllByTestId(imageID)).toHaveLength(1);
      expect(screen.getByText(caption)).toBeVisible();
      expect(
        (
          await entry.database.execute(
            'SELECT * FROM conversation_direct_photo_media',
          )
        ).rows,
      ).toEqual([]);
      await view.unmount();
      await act(() => {
        AppState.currentState = 'background';
        native.emit({ kind: 'phase' });
        if (mode === 'lock') native.lock();
      });
      await act(() => {
        AppState.currentState = 'active';
        native.emit({ kind: 'foreground' });
      });
      view = await render(entry.renderView());
      if (mode !== 'lock') {
        expect(screen.getAllByTestId(imageID)).toHaveLength(1);
        expect(screen.getByText(caption)).toBeVisible();
      }
      await act(() => entry.completePhoto());
      if (mode !== 'lock') {
        await waitFor(() =>
          expect(screen.getByText('합성 이미지 설명')).toBeVisible(),
        );
        expect(screen.getAllByText(caption)).toHaveLength(1);
      }
      const generation = await entry.storage.currentGeneration();
      // This test connects the checked renderer to the SQL port. The native
      // authority and file-seal tests exercise the actual writer separately.
      if (mode === 'complete' || mode === 'delete') {
        photoFixtureFiles.writeFileSync(media, syntheticDirectJPEG);
        const inserted = await entry.database.execute(
          'INSERT INTO conversation_direct_photo_media(reply_id, file_id) SELECT id, ? FROM conversation_direct_photo_replies WHERE id = ? AND authored_caption = ?',
          [fileId, id, caption],
        );
        expect(inserted.rowsAffected).toBe(1);
      }
      await view.unmount();
      view = undefined;
      entry.close();
      active = undefined;

      archive = openSqliteTestDatabase(path);
      const database = archive.database;
      const stored = await createConversationArtifactStorage(
        database,
      ).readSessionPresentationMany('selected', 0, [id]);
      const rows = savedHistoryTranscript(
        stored.flatMap(row =>
          row?.status === 'complete' && row.directPhoto && row.answer
            ? [
                {
                  questionId: -1,
                  answerId: -2,
                  row: {
                    kind: 'answer',
                    id: row.id,
                    createdAt: row.createdAt,
                    directPhoto: true,
                    question: row.question,
                    answer: row.answer,
                  },
                },
              ]
            : [],
        ),
        [],
      );
      const lease = { sessionId: 'selected', version: 0, generation };
      const stop = new AbortController();
      const borrow = jest.fn(async ({ fileId: address }: { fileId: string }) =>
        address === fileId
          ? photoFixtureFiles.readFileSync(media, 'utf8')
          : undefined,
      );
      const finishBorrow = { resolve: (_: string) => {} };
      if (mode === 'delete') {
        borrow.mockImplementationOnce(
          () =>
            new Promise(resolve => {
              finishBorrow.resolve = resolve;
            }),
        );
      }
      const owner = createProtectedColdPhotoDisplay({
        database,
        lease,
        displaySession: sessionId,
        photoReplyId: id,
        signal: stop.signal,
        current: () => true,
        borrow,
      });
      view = await render(protectedColdPhotoFixture(owner, rows));
      if (mode === 'complete') {
        expect((await screen.findByTestId(imageID)).props.source.uri).toBe(
          'data:image/jpeg;base64,' + syntheticDirectJPEG,
        );
        expect(screen.getAllByTestId(imageID)).toHaveLength(1);
        expect(screen.getAllByText(caption)).toHaveLength(1);
        expect(borrow).toHaveBeenCalledTimes(1);
        expect(borrow.mock.calls[0]?.[0]).toMatchObject({
          photoReplyId: id,
          lease,
          fileId,
        });
        await act(() => stop.abort());
        expect(screen.queryByTestId(imageID)).toBeNull();
        expect(screen.getByText(caption)).toBeVisible();
        photoFixtureFiles.unlinkSync(media);
      } else if (mode === 'delete') {
        await waitFor(() => expect(borrow).toHaveBeenCalledTimes(1));
        // Remove the exact reply while its file loan is in flight. Keep the
        // mounted snapshot and owner alive so only SQL reproof can deny paint.
        const removed = await database.execute(
          'DELETE FROM conversation_direct_photo_replies WHERE id = ?',
          [id],
        );
        expect(removed.rowsAffected).toBe(1);
        expect(
          (
            await database.execute(
              'SELECT file_id FROM conversation_direct_photo_media_cleanup',
            )
          ).rows,
        ).toEqual([{ file_id: fileId }]);
        await act(() => finishBorrow.resolve(syntheticDirectJPEG));
        expect(screen.queryByTestId(imageID)).toBeNull();
      } else {
        expect(screen.queryByTestId(imageID)).toBeNull();
        expect(borrow).not.toHaveBeenCalled();
        if (mode === 'lock') expect(rows).toEqual([]);
        else expect(screen.getByText(caption)).toBeVisible();
      }
    } finally {
      await view?.unmount();
      active?.close();
      archive?.close();
      rmSync(root, { recursive: true, force: true });
      AppState.currentState = oldPhase;
      motion.mockRestore();
    }
  },
);
