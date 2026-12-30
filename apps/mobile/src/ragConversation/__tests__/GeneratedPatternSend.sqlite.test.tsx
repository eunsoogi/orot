import '../testSupport/mockDirectPhotoPorts';
import { removeGeneratedMaterialAttachment } from '../testSupport/expectComposerAttachment';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import {
  PatternComposer,
  protectGeneratedPatternSelection,
  selectPatternFromComposer,
} from '../testSupport/generatedPatternPickerHarness';
import {
  commitAndNotifyPatternDeletion,
  materialArchiveData,
  materialArchiveGeneration,
} from '../testSupport/expectMaterialArchive';
const mockNativeProtection = jest.fn<Promise<boolean>, []>();
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockNativeProtection,
    undefined,
    true,
  ),
);
const modelAnswer = '이전에 선택한 분석의 합성 답변';
const patternId = 'test-pattern';
const question = '선택한 이전 결과를 보여 주세요.';
test.each([
  'ready',
  'no-meaningful-difference',
  'revision',
  'lock',
  'recipient',
  'deletion',
  'notified-deletion',
] as const)(
  'an explicitly selected saved pattern reaches only the authorized durable send: %s',
  async mode => {
    const f = await setup(':memory:');
    const db = guardedNativeDatabase(f.db);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const boundary = protectGeneratedPatternSelection(db);
    mockNativeProtection.mockImplementation(boundary.current);
    let sequence = 0;
    const store = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => f.storage,
        createId: () => 'pattern-send-' + ++sequence,
        now: () => date,
      }),
    });
    const fake = publicEvidenceFixture();
    let recipient = fake.selected.recipient;
    const lookup = materialArchiveGeneration(modelAnswer);
    const { data, searchedChunks } = materialArchiveData(db);
    const localData = {
      ...data,
      isCurrentDatabase: () => currentCanonicalEvidenceOwner() === db,
    };
    const invoke = createRagConversationService({
      consent: {
        ...fake.consent,
        isAuthorizationCurrent: () => true,
        subscribeAuthorizationInvalidation: () => () => {},
      },
      queryConsent: { authorize: async () => 'authorized' },
      externalEvidence: { search: jest.fn() },
      loadLocalData: async () => localData,
      selectedAi: async () => ({
        ...fake.selected,
        recipient,
        provider: {
          ...fake.selected.provider,
          generate: lookup,
          capabilities: {
            ...fake.selected.provider.capabilities,
            toolCalling: true,
            streaming: false,
            structuredOutput: false,
          },
        },
      }),
      registry: new LocalEvidenceReferenceRegistry(),
      ragRunner: runRagConversationTurn,
    });
    const send = jest.fn((...args: Parameters<typeof invoke>) =>
      invoke(...args),
    );
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const different = mode !== 'no-meaningful-difference';
      await f.save(patternId, {
        healthPattern: different
          ? savedHealthPattern
          : {
              ...savedHealthPattern,
              status: 'no-meaningful-difference',
              presentation: 'no-meaningful-difference',
              outcomeDifference: 0,
              upper: savedHealthPattern.lower,
            },
        sources: [f.personal],
        citations: [f.personal.reference],
      });
      if (mode === 'ready')
        await f.save('earlier-sort-same-label', {
          healthPattern: savedHealthPattern,
          sources: [f.personal],
          citations: [f.personal.reference],
        });
      await f.save('unselected', {
        answer: 'Unrelated synthetic answer must not enter the wire',
      });
      const id = store.getSnapshot().activeId;
      store.setDraft(id, question);
      const ui = (modelRevision: number) => (
        <PatternComposer
          store={store}
          modelRevision={modelRevision}
          onSend={send}
        />
      );
      view = await render(ui(1));
      await selectPatternFromComposer(mode === 'ready' ? date : undefined);
      await screen.findByRole('button', { name: /^선택한 생성 자료 제거,/ });
      expect(lookup).not.toHaveBeenCalled();
      expect(screen.queryByText(/^보내기를 누르면/)).toBeNull();
      expect(fake.authorize).not.toHaveBeenCalled();
      if (mode === 'revision')
        await f.db.execute(
          "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','changed') WHERE id=?",
          [patternId],
        );
      if (mode === 'deletion')
        await f.db.execute('DELETE FROM conversation_artifacts WHERE id=?', [
          patternId,
        ]);
      if (mode === 'notified-deletion')
        await act(() => commitAndNotifyPatternDeletion(f.db, patternId));
      if (mode === 'lock') boundary.lock();
      if (mode === 'recipient') {
        recipient = 'Different synthetic recipient';
        await view.rerender(ui(2));
      }
      const pressSend = () =>
        act(() => fireEvent.press(screen.getByTestId('rag-conversation-send')));
      await pressSend();
      // A new recipient does not end the choice: its Send goes to that recipient.
      const sendable = ['ready', 'no-meaningful-difference', 'recipient'];
      if (!sendable.includes(mode)) {
        await waitFor(() =>
          expect(store.getSnapshot().sessions[0]?.busy).toBe(false),
        );
        expect(send).not.toHaveBeenCalled();
        expect(lookup).not.toHaveBeenCalled();
        expect(await f.storage.read('pattern-send-2')).toBeNull();
        if (mode === 'notified-deletion') {
          await removeGeneratedMaterialAttachment();
          expect(
            screen.getByRole('button', { name: '첨부 항목 선택' }),
          ).toBeEnabled();
          await pressSend();
          expect(send).toHaveBeenCalledTimes(1);
          expect(send.mock.calls[0]?.[3]).not.toHaveProperty(
            'selectedMaterial',
          );
        }
        return;
      }
      await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
      const outcome = await send.mock.results[0]?.value;
      expect(outcome).toMatchObject({
        status: 'answer',
        answer: expect.stringContaining('아래 출처'),
      });
      if (outcome?.status !== 'answer' || !outcome.committedRecordingCitations)
        throw Error('Missing saved source target');
      // Choosing the source was the decision; the stored consent names the recipient.
      expect(alert).not.toHaveBeenCalled();
      expect(fake.authorize).toHaveBeenCalledWith(
        expect.objectContaining({ recipient }),
      );
      const [first, second] = lookup.mock.calls.map(([request]) =>
        JSON.stringify(request.messages),
      );
      expect(first).not.toContain('분석 기간');
      expect(second).toContain('분석 기간');
      expect(second).toContain(different ? 'ready' : mode);
      expect(second).not.toMatch(
        /Unrelated synthetic answer|sourceRecordIds|selected-synthetic|test-pattern/,
      );
      expect(searchedChunks).toEqual([]);
      const { target } = outcome.committedRecordingCitations;
      const stored = await f.storage.read(target.turnId);
      expect(stored?.sources).toMatchObject([
        {
          kind: 'generated_conversation',
          id: patternId,
          reference: { locator: { view: 'selected_health_pattern' } },
        },
      ]);
      await view.unmount();
      view = undefined;
      const signal = fake.controller.signal;
      const archive = createArchivedCitationService(async () => localData);
      const opened = await archive.resolve(target, 0, signal);
      if (opened?.kind !== 'detail')
        throw Error('Missing persisted selected pattern');
      expect(
        await archive.read(opened.owner, opened.reference, signal),
      ).toMatchObject({
        status: 'available',
        document: {
          conversation: { answer: expect.stringContaining('분석 기간') },
        },
      });
      await f.db.execute('DELETE FROM conversation_artifacts WHERE id = ?', [
        patternId,
      ]);
      expect(
        await archive.read(opened.owner, opened.reference, signal),
      ).not.toMatchObject({ status: 'available' });
    } finally {
      await view?.unmount();
      store.dispose();
      boundary.restore();
      alert.mockRestore();
      f.close();
    }
  },
);
