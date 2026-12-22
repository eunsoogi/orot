import { settingsConsentAuthority } from '../../../agent/execution/testSupport/syntheticConsentAuthority';
import {
  beginConsentReset,
  finishConsentReset,
} from '../../../agent/execution/consentRevision';
import { captureObservedVoiceCloseAuthority } from '../../../voiceConversation/observedVoiceCaptions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { ConversationSender } from '../../../ragConversation/conversationSessionTypes';
import { conversationHistoryPageOption } from '../conversationHistoryPageOption';
import { quarantinedHistoryFixture } from '../testSupport/quarantinedHistoryFixture';

const session = { id: 'synthetic-voice-session', version: 0 };
const timestamp = '2026-10-08T00:00:00.000Z';
const model = { providerId: 'synthetic', modelId: 'synthetic' };
const first = { callId: 'live-100-1', durationSeconds: 45 };
const second = { callId: 'live-101-2', durationSeconds: 30 };
const firstFragment = 'Synthetic first user fragment';
const secondFragment = 'Synthetic second user fragment';
const unprovenText = 'Synthetic text with an unsupported finality label';

const observedFixture = (callId: string, text: string) => ({
  callId,
  status: 'observed_incomplete',
  lines: [
    { order: 1, role: 'user', text },
    { order: 2, role: 'assistant', text: 'Synthetic reply to ' + text },
  ],
});

// Run the production authority transitions with synthetic persistence. The
// history callback observes context assembly, not an outbound provider call.
// Provider consent is checked at dispatch; it never deletes saved text.
test.each(['unchanged', 'reset', 'voice', 'conversation'] as const)(
  'an owned Live close saves speech for follow-up history only under its own authority (%s)',
  async authority => {
    const fixture = await quarantinedHistoryFixture();
    const readPage = conversationHistoryPageOption(fixture.input, fixture.open);
    let identity = 0;
    const open = () =>
      createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: fixture.open,
          createId: () => `synthetic-voice-request-${++identity}`,
          now: () => timestamp,
        }),
        continuousSession: async () => ({
          ...session,
          model,
          updatedAt: timestamp,
        }),
        restoreSession: async () => [],
        restoreSessionPage: readPage,
        readPlainContextPage: fixture.storage.readPlainContextPage,
        useProtectedPromptHistory: true,
      });
    const active = open();
    let reopened: ReturnType<typeof open> | undefined;
    try {
      await fixture.storage.createSession(
        session.id,
        await fixture.storage.currentGeneration(),
      );
      await active.synchronizeModel();
      const owner = active.getSnapshot().activeId;
      const source = settingsConsentAuthority('voice');
      const recipient = settingsConsentAuthority('conversation');
      await source.activate();
      await recipient.activate();
      const sourceCurrent = source.witness(
        (await source.current())!.generation,
      );
      const recipientCurrent = recipient.witness(
        (await recipient.current())!.generation,
      );
      expect([sourceCurrent(), recipientCurrent()]).toEqual([true, true]);
      const acceptFirst = active.captureVoiceEnd(owner, first.callId)!;
      const current = captureObservedVoiceCloseAuthority();
      expect(current()).toBe(true);
      const firstCaptions = observedFixture(first.callId, firstFragment);
      const secondCaptions = observedFixture(second.callId, secondFragment);
      if (authority === 'reset') {
        beginConsentReset();
        finishConsentReset();
        expect(current()).toBe(false);
      }
      await acceptFirst(first, firstCaptions, current);
      expect(acceptFirst(first, firstCaptions, () => true)).toBeUndefined();

      const acceptSecond = active.captureVoiceEnd(owner, second.callId)!;
      expect(acceptSecond(first, firstCaptions, () => true)).toBeUndefined();
      await acceptSecond(second, secondCaptions, () => true);

      const unproven = { callId: 'live-102-3', durationSeconds: 15 };
      await active.captureVoiceEnd(owner, unproven.callId)!(
        unproven,
        // A caller-supplied label cannot confer native finality.
        {
          ...observedFixture(unproven.callId, unprovenText),
          status: 'finalized',
        },
        () => true,
      );
      active.dispose();

      if (authority === 'voice' || authority === 'conversation') {
        const revoked = settingsConsentAuthority(authority);
        await revoked.revoke();
        expect(await revoked.current()).toBeNull();
        expect((await revoked.reviewState(false))?.kind).toBe('revoked');
        expect(current()).toBe(true);
      }
      expect([sourceCurrent(), recipientCurrent()]).toEqual([
        authority !== 'voice',
        authority !== 'conversation',
      ]);
      reopened = open();
      await reopened.synchronizeModel();
      const id = reopened.getSnapshot().activeId;
      const page = await readPage(session.id, new AbortController().signal);
      expect(page.taskCards).toEqual(
        expect.arrayContaining(
          [first, second, unproven].map(({ callId, durationSeconds }) =>
            expect.objectContaining({
              id: `voice-end:${callId}`,
              task: { kind: 'voice_end', durationSeconds },
            }),
          ),
        ),
      );
      expect(page.taskCards).toHaveLength(3);
      const readCaptions = (callId: string) =>
        fixture.storage.readObservedVoiceCaptions(
          session.id,
          session.version,
          `voice-end:${callId}`,
        );
      expect(await readCaptions(first.callId)).toEqual(
        authority === 'reset' ? undefined : firstCaptions,
      );
      expect(await readCaptions(second.callId)).toEqual(secondCaptions);
      expect(await readCaptions(unproven.callId)).toBeUndefined();

      const send = jest.fn<
        ReturnType<ConversationSender>,
        Parameters<ConversationSender>
      >(async () => ({ status: 'insufficient' }));
      await reopened.sendPrompt(id, 'Synthetic follow-up question', send);
      expect(send).toHaveBeenCalledTimes(1);
      const [prompt, history, , observer] = send.mock.calls[0]!;
      expect(prompt).toBe('Synthetic follow-up question');
      // Nothing was typed, so no message is invented from the calls.
      expect(history).toEqual([]);
      const saved = (await fixture.storage.readEligiblePromptSession(
        session.id,
        session.version,
        new AbortController().signal,
      ))!;
      const input = JSON.stringify(saved);
      expect(input.includes(firstFragment)).toBe(authority !== 'reset');
      expect(input).toContain(secondFragment);
      expect(input).not.toContain(unprovenText);
      expect(observer?.retentionSession).toEqual(session);

      const hide = await fixture.storage.hideSession(
        session.id,
        session.version,
      );
      expect(hide).not.toBeNull();
      await expect(
        readPage(session.id, new AbortController().signal),
      ).rejects.toThrow('Conversation is unavailable.');

      await fixture.storage.deleteSession(session.id);
      await expect(readCaptions(second.callId)).rejects.toThrow();
      const remaining = await fixture.database.execute(
        'SELECT marker_id FROM conversation_voice_observed_captions WHERE session_id = ?',
        [session.id],
      );
      expect(remaining.rows).toHaveLength(0);
      await expect(
        readPage(session.id, new AbortController().signal),
      ).rejects.toThrow('Conversation is unavailable.');
    } finally {
      active.dispose();
      reopened?.dispose();
      fixture.close();
    }
  },
);
