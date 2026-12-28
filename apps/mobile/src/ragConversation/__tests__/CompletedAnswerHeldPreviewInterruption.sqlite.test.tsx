import { act, render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import {
  withReopenableDatabase,
  type ReopenableFixture,
} from '../../../test-support/withMigratedDatabase';
import { gate } from '../../../test-support/deferred';
import { installProviderDiagnosticsBridge } from '../../../test-support/providerDiagnosticsBridge';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import type { ConversationSender } from '../conversationSessionTypes';
import { Transcript, at } from '../testSupport/savedHistoryDisplayFixture';
import { departingApp } from '../testSupport/departingApp';
import { settle } from '../testSupport/leaveWhileRemembering';
import { t } from '../../i18n';
const question = 'Synthetic preview question';
const draftPreview = 'Synthetic unvalidated preview';
const answer = 'Synthetic validated answer after preview';
const stopped = t('conversationInterruption.protected-data');
async function heldPreview(db: ReopenableFixture) {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const storage = createConversationArtifactStorage(db.database);
  const rows = async (query: string) => (await db.database.execute(query)).rows;
  const written = gate();
  const acknowledge = gate();
  const os = departingApp();
  const preview = { body: undefined as unknown, saved: false, writes: 0 };
  const sessionId = 'synthetic-session';
  const turnId = 'synthetic-turn';
  const ids = [sessionId, turnId];
  const retention = createConversationSessionRetention({
    openStorage: async () => ({
      ...storage,
      async writePreview(...args) {
        preview.writes++;
        preview.saved = await storage.writePreview(...args);
        preview.body = (
          await rows('SELECT body FROM conversation_request_previews')
        )[0]?.body;
        written.release();
        await acknowledge.wait;
        return preview.saved;
      },
    }),
    now: () => at(1),
    createId: () => ids.shift()!,
  });
  const live = createConversationSessions({
    retention,
    execution: os.execution,
  });
  let requestSignal: AbortSignal | undefined;
  const report = jest.fn();
  const restoreDiagnostics = installProviderDiagnosticsBridge(report);
  const sender: jest.MockedFunction<ConversationSender> = jest.fn(
    async (prompt, _history, signal, observer) => {
      if (
        !signal ||
        !observer?.onPreviewBoundary ||
        !observer.onPreviewPrepared ||
        !observer.onTaskStreamEvent
      )
        throw Error('Stock preview owner missing');
      requestSignal = signal;
      const boundary = await observer.onPreviewBoundary();
      await observer.onPreviewPrepared(boundary, {
        providerId: 'fixture-provider',
        modelId: 'fixture-model',
        sources: [],
      });
      observer.onTaskStreamEvent({ type: 'text_delta', text: draftPreview });
      await written.wait;
      const retained = createConversationRetentionBridge({
        signal,
        observer,
        question: prompt,
        providerId: 'fixture-provider',
        modelId: 'fixture-model',
        registry: new LocalEvidenceReferenceRegistry(),
      });
      retained.onValidatedEvidence([]);
      return finishRagConversation({
        outcome: { status: 'answer', answer, citations: [] },
        publicSearch: { status: 'success' },
        retention: retained,
        signal,
        continuation: false,
      });
    },
  );
  const mounted = await render(<Transcript store={live} />);
  const visible = (view: typeof mounted) =>
    waitFor(() => expect(view.getByText(answer)).toBeVisible());
  const session = () => live.getSnapshot().sessions[0]!;
  let send: Promise<unknown> | undefined;
  let viewClosed = false;
  const physicalWrites = async () =>
    (await rows('SELECT total_changes() AS written'))[0]!.written;
  const requestRows = () => rows('SELECT * FROM conversation_requests');
  const shown = () => ({
    messages: session().messages,
    draft: session().draft,
    pending: session().pendingMessage,
  });
  try {
    await act(async () => {
      live.setDraft(1, question);
      send = live.send(1, sender);
    });
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(
        'rag',
        'conversation_preview_flush',
        'started',
      ),
    );
    expect(preview).toEqual({ saved: true, body: draftPreview, writes: 1 });
    expect(
      await rows('SELECT body FROM conversation_request_previews'),
    ).toEqual([]);
    expect(session().busy).toBe(true);
    expect(os.heldLeases()).toBeGreaterThan(0);
    expect(requestSignal?.aborted).toBe(false);
    const before = shown();
    expect(before).toMatchObject({
      messages: [
        { role: 'user', content: question },
        {
          role: 'assistant',
          content: answer,
          retainedTurnId: turnId,
          toolMessageId: turnId,
        },
      ],
      draft: '',
      pending: null,
    });
    expect(before.messages.some(row => row.incomplete || row.failed)).toBe(
      false,
    );
    await visible(mounted);
    const raw = await requestRows();
    expect(raw).toMatchObject([
      { status: 'completed', interruption_reason: null },
    ]);
    const identities = await storage.listCompletionIdentities();
    expect(identities).toHaveLength(1);
    expect(identities[0]).toMatchObject({
      requestId: turnId,
      sessionId,
      sessionVersion: 0,
      messageId: turnId,
    });
    expect(await storage.readCommittedCompletion(identities[0]!)).toBe(answer);
    const priorWrites = await physicalWrites();
    await act(os.lock);
    await settle();
    expect(requestSignal?.aborted).toBe(true);
    expect(await os.execution.protectedDataAvailable()).toBe(false);
    expect(await physicalWrites()).toBe(priorWrites);
    await act(os.open);
    await settle();
    expect(await physicalWrites()).toBe(priorWrites);
    const locked = shown();
    await act(async () => {
      os.unlock();
      acknowledge.release();
      await send;
    });
    const returned = shown();
    expect(session().busy).toBe(false);
    await visible(mounted);
    const stoppedAfterReturn = mounted.queryAllByText(stopped).length;
    expect(sender).toHaveBeenCalledTimes(1);
    expect(preview.writes).toBe(1);
    expect(await requestRows()).toEqual(raw);
    expect(
      await rows('SELECT * FROM ordinary_conversation_memory_notes'),
    ).toEqual([]);
    await mounted.unmount();
    live.dispose();
    viewClosed = true;
    db.disconnect();
    db.reopen();
    const reopened = createConversationArtifactStorage(db.database);
    const strict = jest.fn(() => {
      throw Error('Display-only history cannot allocate or restore inference');
    });
    const fresh = createConversationSessions({
      retention: createConversationSessionRetention({
        openStorage: async () => reopened,
        now: () => at(2),
        createId: strict,
      }),
      restoreSession: strict,
      restoreSessionPage: strict,
      readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
        async () => reopened,
      ),
    });
    const cold = await render(<Transcript store={fresh} />);
    try {
      await act(async () => {
        await fresh.attachExisting(sessionId, 0, String(raw[0]!.created_at));
      });
      await visible(cold);
      expect(cold.queryByText(stopped)).toBeNull();
      expect(strict).not.toHaveBeenCalled();
      expect(await reopened.listCompletionIdentities()).toEqual(identities);
      expect(await reopened.readCommittedCompletion(identities[0]!)).toBe(
        answer,
      );
      expect(await requestRows()).toEqual(raw);
    } finally {
      await cold.unmount();
      fresh.dispose();
    }
    expect({ locked, returned, stoppedAfterReturn }).toEqual({
      locked: before,
      returned: before,
      stoppedAfterReturn: 0,
    });
  } finally {
    restoreDiagnostics();
    written.release();
    acknowledge.release();
    if (!viewClosed) {
      await act(async () => {
        os.comeBack();
        await send?.catch(() => {});
      });
      await mounted.unmount();
      live.dispose();
    }
    jest.restoreAllMocks();
  }
}
test(
  'lock with a saved preview acknowledgement still outstanding preserves the actual committed answer',
  () => withReopenableDatabase(heldPreview),
  20000,
);
