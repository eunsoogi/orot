import '../testSupport/mockDirectPhotoPorts';
import '../testSupport/mockSelectedFileAuthorization';
import '../testSupport/mockConversationFilePicker';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import {
  mediaToolTurnFixture,
  scriptedMediaTurn,
} from '../../aiFeatures/integration/testSupport/mediaToolTurnFixture';
import {
  withPhotoToolTurns,
  withFileToolTurns,
} from '../../aiFeatures/integration/testSupport/mediaToolPorts';
import { ResolveArchivedCitationContext } from '../useArchivedCitationOpen';
import { conversationDirectPhotoPorts } from '../conversationDirectPhotoPorts';
import { ConversationMessage } from '../ConversationMessage';
import {
  savedHistoryTranscript,
  prependSavedHistoryDisplay,
} from '../conversationSavedHistoryDisplay';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';
import { approveSyntheticFile } from '../testSupport/approveSyntheticFile';
import { createConversationSessionRetention } from '../conversationSessionRetention';

afterEach(() => jest.restoreAllMocks());
const prompt = 'Compare my lab results.';
const answer = 'Synthetic comparison.';
const sourceButton = /^rag-conversation-message-\d+-citation-/;
test.each([
  ['photo', false],
  ['file', false],
  ['photo', true],
  ['file', true],
] as const)(
  '%s composer through cold reopen, revoke at insert = %s',
  async (kind, revoke) => {
    await withReopenableDatabase(async db => {
      const f = mediaToolTurnFixture();
      let current = true;
      Object.assign(f.consent, { isAuthorizationCurrent: () => current });
      if (revoke) {
        const transaction = db.database.transaction.bind(db.database);
        db.database.transaction = work =>
          transaction(async tx => {
            const execute = tx.execute.bind(tx);
            tx.execute = async (sql, binds) => {
              const result = await execute(sql, binds);
              if (
                /^INSERT INTO conversation_(direct_photo_replies|artifacts) /.test(
                  sql,
                )
              )
                current = false;
              return result;
            };
            await work(tx);
          });
      }
      const record = f.source.record;
      await createRecordRepository(db.database).put('symptom_entry', record);
      const turn = scriptedMediaTurn(
        [
          {
            id: 'a',
            name: 'local-personal-records',
            arguments: { query: 'synthetic note' },
          },
        ],
        answer,
      );
      const isPhoto = kind === 'photo';
      const sessionId = 'selected';
      if (isPhoto) {
        withPhotoToolTurns(turn);
        jest
          .mocked(conversationDirectPhotoPorts.hasPicker)
          .mockReturnValue(true);
        const photo = await directPhotoComposerFixture({
          database: db.database,
          mediaTools: f.tools,
        });
        const view = await render(photo.view);
        await act(() => photo.store.setDraft(photo.session().id, prompt));
        await fireEvent.press(view.getByRole('button', { name: '사진 첨부' }));
        await fireEvent.press(view.getByTestId('rag-conversation-send'));
        if (revoke) {
          await waitFor(() => expect(current).toBe(false));
          expect(view.queryByText(answer)).toBeNull();
        } else {
          await view.findByText(answer);
          expect(view.getByTestId(sourceButton)).toBeEnabled();
        }
        await view.unmount();
        photo.close();
      } else {
        withFileToolTurns(turn);
        approveSyntheticFile();
        const storage = createConversationArtifactStorage(db.database);
        let next = 0;
        const { store, view, id } = await renderStagedFileComposer(prompt, {
          mediaTools: f.tools,
          retention: createConversationSessionRetention({
            openStorage: async () => storage,
            createId: () => (next++ === 0 ? sessionId : 'synthetic-turn'),
            now: () => new Date().toISOString(),
          }),
        });
        await fireEvent.press(view.getByTestId('rag-conversation-send'));
        const message = store
          .getSnapshot()
          .sessions.find(s => s.id === id)!
          .messages.at(-1)!;
        if (revoke) expect(message?.content).not.toBe(answer);
        else {
          expect(message.content).toBe(answer);
          await view.rerender(
            <ConversationMessage
              message={message}
              onOpenSource={jest.fn()}
              onLinkError={jest.fn()}
            />,
          );
          expect(view.getByTestId(sourceButton)).toBeEnabled();
        }
        await view.unmount();
        store.dispose();
      }
      db.reopen();
      const storage = createConversationArtifactStorage(db.database);
      const raw = await db.database.execute(
        isPhoto
          ? 'SELECT tool_sources FROM conversation_direct_photo_replies'
          : 'SELECT result_json FROM conversation_artifacts',
      );
      if (revoke) {
        expect(current).toBe(false);
        expect(raw.rows).toHaveLength(0);
        if (!isPhoto) {
          const reqs = await db.database.execute(
            'SELECT status, interruption_reason FROM conversation_requests',
          );
          expect(reqs.rows).toEqual([
            { status: 'interrupted', interruption_reason: 'user-stopped' },
          ]);
        }
        return;
      }
      expect(raw.rows).toHaveLength(1);
      expect(JSON.stringify(raw.rows)).toContain(record.id);
      expect(JSON.stringify(raw.rows)).not.toMatch(
        /Synthetic note|memory-private|jpegBase64|SGVsbG8gd29ybGQ=/,
      );
      const signal = new AbortController().signal;
      const { rows } = await conversationSavedHistoryDisplayOption(
        async () => storage,
      )(sessionId, 0, signal);
      const restored = savedHistoryTranscript(
        prependSavedHistoryDisplay(rows, [], () => 1),
        [],
      ).at(-1)!;
      expect(restored.content).toBe(answer);
      const archive = createArchivedCitationService(async () => ({
        ...f.source.data,
        repository: createLocalHealthEvidenceRepository(db.database),
        openConversationArtifactStorage: async () => storage,
      }));
      const open = jest.fn();
      const view = await render(
        <ResolveArchivedCitationContext.Provider value={archive.resolve}>
          <ConversationMessage
            message={restored}
            onOpenSource={open}
            onLinkError={jest.fn()}
          />
        </ResolveArchivedCitationContext.Provider>,
      );
      await fireEvent.press(view.getByTestId(sourceButton));
      await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
      const [reference, owner] = open.mock.calls[0]!;
      const read = () => archive.read(owner, reference, signal);
      expect(await read()).toMatchObject({
        status: 'available',
        document: { records: [{ record: { id: record.id } }] },
      });
      const repo = createRecordRepository(db.database);
      await repo.put('symptom_entry', { ...record, description: 'Changed' });
      expect((await read()).status).not.toBe('available');
      await repo.delete('symptom_entry', record.id);
      expect((await read()).status).not.toBe('available');
      expect(turn.start).toHaveBeenCalledTimes(1);
      expect(turn.continuations).toHaveLength(1);
    });
  },
);
