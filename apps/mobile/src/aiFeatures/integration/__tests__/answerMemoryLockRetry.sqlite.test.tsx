import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { archivedConversationAnswerTarget } from '../../../ragConversation/archivedConversationAnswerTarget';
import { prependSavedHistoryDisplay } from '../../../ragConversation/conversationSavedHistoryDisplay';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationSavedHistoryDisplayOption } from '../conversationSavedHistoryDisplayOption';
import {
  originalAnswerBody,
  retryCommand,
  setupAnswerMemoryLockRetry,
} from '../testSupport/answerMemoryLockRetryFixture';

const answerRetryModels = [
  APPLE_PROVIDER_ID,
  'chatgpt-plan:synthetic',
] as const;

function createRunner() {
  let turnKind: 'save' | 'answer' = 'save';
  const runner: typeof runRagConversationTurn = async options => {
    if (turnKind === 'answer') {
      options.onValidatedEvidence?.([]);
      return {
        status: 'answer',
        answer: '새로 만든 수분 섭취 답변이에요.',
        citations: [],
      };
    }
    const action = options.workflow.actions?.find(
      a => a.id === 'remember-conversation-answer',
    );
    const signal = new AbortController().signal;
    const op = {
      operationRunId: options.workflow.execution.operationRunId,
      operationKey: 'tool-1',
    };
    const input = { target: 'previous_completed_answer' };
    if (
      action?.completion !== 'host_terminal' ||
      !(await action.authorize(input, signal, op))
    )
      return { status: 'answer', answer: '도구 없음', citations: [] };
    await action.execute({ input, ...op, signal });
    await options.workflow.confirmTerminalLocalAction?.({
      input,
      ...op,
      toolId: action.id,
      toolVersion: action.version,
      signal,
    });
    return { status: 'answer', answer: 'Untrusted', citations: [] };
  };
  return {
    runner,
    setAnswerMode: (kind: 'save' | 'answer') => {
      turnKind = kind;
    },
  };
}

describe.each(answerRetryModels)(
  'answer memory lock and retry on %s',
  providerId => {
    test('cycle-type restores command, saves failed notice flag, and retype saves only the original', async () => {
      const { runner } = createRunner();
      const s = await setupAnswerMemoryLockRetry(providerId, runner);
      try {
        await s.submit(retryCommand);
        await waitFor(() => expect(s.entered.reached()).toBe(true));
        await s.lock();
        await s.unlock();
        await act(async () => {
          s.pause.open();
        });
        await waitFor(() => expect(s.active().busy).toBe(false));
        await waitFor(async () => expect(await s.lines()).toHaveLength(1));
        expect(await s.storage.listSavedConversationAnswers()).toEqual([]);
        expect(s.active().draft).toBe(retryCommand);
        expect((await s.lines())[0]).toMatchObject({
          state: 'failed',
          item_id: null,
        });
        await s.submit(retryCommand);
        await waitFor(() => expect(s.active().busy).toBe(false));
        const reopened = createConversationArtifactStorage(s.f.database);
        expect(
          (await reopened.listSavedConversationAnswers()).map(
            x => x.artifactId,
          ),
        ).toEqual(['turn-1']);
        expect(
          await reopened.readSavedConversationAnswer('turn-1', () => true),
        ).toBe(originalAnswerBody);
      } finally {
        await s.cleanup();
      }
    });

    test('held-press records failure line, restores input, and explicit restart saves only the original', async () => {
      const { runner } = createRunner();
      const s = await setupAnswerMemoryLockRetry(providerId, runner);
      try {
        await s.submit(retryCommand);
        await waitFor(() => expect(s.entered.reached()).toBe(true));
        await s.lock();
        await act(async () => {
          s.pause.open();
        });
        await waitFor(() => expect(s.active().busy).toBe(false));
        await waitFor(async () => expect(await s.lines()).toHaveLength(1));
        await s.unlock();
        expect(await s.storage.listSavedConversationAnswers()).toEqual([]);
        expect(s.active().draft).toBe(retryCommand);
        await act(async () => {
          fireEvent.press(screen.getByText('다시 요청'));
        });
        const buttons = s.alert.mock.calls.at(-1)?.[2];
        const restart = buttons?.find(b => b.text === '다시 요청');
        expect(restart?.onPress).toBeDefined();
        await act(async () => {
          restart?.onPress?.();
        });
        await waitFor(() => expect(s.active().busy).toBe(false));
        const reopened = createConversationArtifactStorage(s.f.database);
        expect(
          (await reopened.listSavedConversationAnswers()).map(
            x => x.artifactId,
          ),
        ).toEqual(['turn-1']);
      } finally {
        await s.cleanup();
      }
    });

    test('reopened archive marks interrupted failed save so retry keeps targeting turn-1', async () => {
      const { runner } = createRunner();
      const s = await setupAnswerMemoryLockRetry(providerId, runner);
      try {
        await s.submit(retryCommand);
        await waitFor(() => expect(s.entered.reached()).toBe(true));
        await s.lock();
        await act(async () => {
          s.pause.open();
        });
        await waitFor(() => expect(s.active().busy).toBe(false));
        await waitFor(async () => expect(await s.lines()).toHaveLength(1));
        await s.unlock();
        const [row] = await s.storage.readSessionPresentationMany('s1', 0, [
          'turn-2',
        ]);
        expect(row).toMatchObject({
          id: 'turn-2',
          status: 'interrupted',
          unsavedAnswerMemory: true,
        });
        const readDisplay = conversationSavedHistoryDisplayOption(
          async () => s.storage,
        );
        const page = await readDisplay('s1', 0, new AbortController().signal);
        let nextDisplayId = 100;
        const archivedSession = {
          ...s.active(),
          messages: [],
          savedHistoryDisplay: prependSavedHistoryDisplay(
            page.rows,
            [],
            () => ++nextDisplayId,
          ),
        };
        const target = archivedConversationAnswerTarget({
          session: archivedSession,
          find: () => archivedSession,
          lease: () => ({ id: 's1', version: 0 }),
          current: () => true,
        });
        expect(target?.id).toBe('turn-1');
        expect(target?.matches(originalAnswerBody)).toBe(true);
      } finally {
        await s.cleanup();
      }
    });

    test('cycle-draft keeps user draft and new-source targets the newer real answer', async () => {
      const { runner, setAnswerMode } = createRunner();
      const s = await setupAnswerMemoryLockRetry(providerId, runner);
      try {
        await s.submit(retryCommand);
        await waitFor(() => expect(s.entered.reached()).toBe(true));
        await act(async () => {
          fireEvent.changeText(
            screen.getByTestId('rag-conversation-input'),
            '다른 초안',
          );
        });
        await s.lock();
        await s.unlock();
        await act(async () => {
          s.pause.open();
        });
        await waitFor(() => expect(s.active().busy).toBe(false));
        expect(s.active().draft).toBe('다른 초안');
        expect(await s.storage.listSavedConversationAnswers()).toEqual([]);
        setAnswerMode('answer');
        await s.submit('새 질문');
        await waitFor(() => expect(s.active().busy).toBe(false));
        setAnswerMode('save');
        await s.submit(retryCommand);
        await waitFor(() => expect(s.active().busy).toBe(false));
        const saved = await s.storage.listSavedConversationAnswers();
        expect(saved.map(x => x.artifactId)).toEqual(['turn-3']);
      } finally {
        await s.cleanup();
      }
    });
  },
);
