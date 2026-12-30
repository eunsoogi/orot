import { pairRows } from '../../../test-support/pairRows';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { installProviderDiagnosticsBridge } from '../../../test-support/providerDiagnosticsBridge';
import { modelReply } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { t } from '../../i18n';
import type { ConversationSession } from '../conversationSessionTypes';
import { conversationInApp } from '../testSupport/conversationInApp';
import { departingApp } from '../testSupport/departingApp';
import { preference, settle } from '../testSupport/leaveWhileRemembering';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';
import { coldSessionFixture } from '../testSupport/coldSessionFixture';

const warmAnswer = `${modelReply}\n\n${t('externalMedicalEvidence.publicSearchUnavailableNotice')}`;
const coldAnswer = '어떤 점이 궁금하신가요?';
const exactBody = { normalizer: (value: string) => value };
const stopped = t('conversationInterruption.protected-data');

function shown(session: ConversationSession) {
  return {
    pending: session.pendingMessage,
    draft: session.draft,
    users: session.messages
      .filter(row => row.role === 'user')
      .map(row => ({
        id: row.id,
        content: row.content,
        failed: row.failed ?? false,
      })),
    replies: session.messages
      .filter(row => row.role === 'assistant')
      .map(row => ({
        id: row.id,
        content: row.content,
        incomplete: row.incomplete ?? false,
        interruption: row.interruptionReason,
        retained: row.retainedTurnId,
        tool: row.toolMessageId,
      })),
  };
}

type Shown = ReturnType<typeof shown>;

function expectPublished(
  view: Shown | undefined,
  answer: string,
  draft: string,
) {
  expect(view).toMatchObject({
    pending: null,
    draft,
    users: [{ failed: false }],
    replies: [{ content: answer, incomplete: false, interruption: undefined }],
  });
  expect(view?.replies[0]?.retained).toBeTruthy();
  expect(view?.replies[0]?.retained).toBe(view?.replies[0]?.tool);
}

describe('a live answer', () => {
  test.each(
    pairRows(
      [
        'conversation_photo_flush',
        'conversation_preview_flush',
        'conversation_activity_flush',
        'conversation_lifetime_settle',
      ],
      [APPLE_PROVIDER_ID, 'anthropic-api'],
    ),
  )(
    'a native lock at the live finalization boundary %s preserves the committed turn: %s',
    async (stage, provider) => {
      let os!: ReturnType<typeof departingApp>;
      jest
        .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
        .mockResolvedValue(true);
      const f = await conversationInApp(provider, {
        automatic: false,
        model: {},
        execution: display => {
          os = departingApp(display.move);
          return os.execution;
        },
      });
      let observed = 0;
      let before: Shown | undefined;
      let held = 0;
      let providerCalls = 0;
      const restore = installProviderDiagnosticsBridge(
        (feature, step, outcome) => {
          if (feature !== 'rag' || step !== stage || outcome !== 'started')
            return;
          observed++;
          if (observed !== 1) return;
          before = shown(f.session());
          held = os.heldLeases();
          providerCalls = f.model.generate.mock.calls.length;
          os.lock();
        },
      );
      try {
        await f.ready();
        await submit(preference);
        await settle();
        await waitFor(() => expect(f.session().busy).toBe(false));
        expect(observed).toBe(1);
        expect(held).toBeGreaterThan(0);
        expect(providerCalls).toBeGreaterThan(0);
        expect(await os.execution.protectedDataAvailable()).toBe(false);
        expectPublished(before, warmAnswer, '');
        const locked = shown(f.session());
        const identities = await f.storage.listCompletionIdentities();
        expect(identities).toHaveLength(1);
        expect(before?.replies[0]?.retained).toBe(identities[0]!.requestId);
        expect(await f.storage.readCommittedCompletion(identities[0]!)).toBe(
          warmAnswer,
        );
        const requests = () =>
          f.database.execute(
            'SELECT status, interruption_reason FROM conversation_requests',
          );
        const raw = (await requests()).rows;
        expect(raw).toEqual([
          { status: 'completed', interruption_reason: null },
        ]);
        expect(await f.savedNotes()).toEqual([]);
        expect(f.settlements).toEqual([]);
        await act(os.comeBack);
        await settle();
        await waitFor(() =>
          expect(screen.getByText(warmAnswer, exactBody)).toBeVisible(),
        );
        expect(f.model.generate.mock.calls).toHaveLength(providerCalls);
        expect(await f.storage.listCompletionIdentities()).toEqual(identities);
        expect((await requests()).rows).toEqual(raw);
        expect(await f.savedNotes()).toEqual([]);
        expect(f.settlements).toEqual([]);
        expect({
          locked,
          returned: shown(f.session()),
          stopped: screen.queryAllByText(stopped).length,
        }).toEqual({
          locked: before,
          returned: before,
          stopped: 0,
        });
      } finally {
        await act(os.comeBack);
        restore();
        await f.close();
      }
    },
    20000,
  );
});

test.each([
  'conversation_activity_flush',
  'conversation_stop_fence',
  'conversation_lifetime_settle',
])(
  'a native lock at the adopted cold finalization boundary %s cannot mark the replaced answer incomplete',
  async stage => {
    const f = await coldSessionFixture();
    let observed = 0;
    let before: Shown | undefined;
    let providerCalls = 0;
    let lockDelivered = false;
    const restore = installProviderDiagnosticsBridge(
      (feature, step, outcome) => {
        if (feature !== 'rag' || step !== stage || outcome !== 'started')
          return;
        observed++;
        if (observed !== 1) return;
        before = shown(f.session());
        providerCalls = f.generate.mock.calls.length;
        lockDelivered = f.lock();
      },
    );
    try {
      await f.requests.resumeCold(1, 'request');
      expect(observed).toBe(1);
      expect(f.begin).toHaveBeenCalledTimes(1);
      expect(lockDelivered).toBe(true);
      expect(providerCalls).toBe(1);
      expectPublished(before, coldAnswer, 'unsent next question');
      expect(before?.replies[0]?.id).toBe(-2);
      expect(before?.replies[0]?.retained).toBe('request');
      const identity = {
        requestId: 'request',
        sessionId: 'session',
        sessionVersion: 0,
        messageId: 'request',
      };
      expect(await f.storage.listCompletionIdentities()).toMatchObject([
        identity,
      ]);
      expect(await f.storage.readCommittedCompletion(identity)).toBe(
        coldAnswer,
      );
      expect(
        (
          await f.connection.database.execute(
            'SELECT status, interruption_reason FROM conversation_requests',
          )
        ).rows,
      ).toEqual([{ status: 'completed', interruption_reason: null }]);
      expect(
        (
          await f.connection.database.execute(
            'SELECT * FROM ordinary_conversation_memory_notes',
          )
        ).rows,
      ).toEqual([]);
      expect(f.createId).not.toHaveBeenCalled();
      expect(f.generate.mock.calls).toHaveLength(providerCalls);
      expect(f.session().busy).toBe(false);
      const locked = shown(f.session());
      f.unlock();
      expect({ locked, returned: shown(f.session()) }).toEqual({
        locked: before,
        returned: before,
      });
    } finally {
      f.unlock();
      restore();
      f.requests.dispose();
      f.connection.close();
    }
  },
  20000,
);
