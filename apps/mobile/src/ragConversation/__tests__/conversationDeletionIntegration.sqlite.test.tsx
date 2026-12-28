import { fireEvent, render, screen } from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createResearchArtifactStorage } from '../../storage/researchArtifactStorage';
import { prepareSingleAnswerDeletion } from '../../storage/singleAnswerDeletion';
import { prepareVoiceCallDeletion } from '../../storage/voiceCallDeletion';
import { prepareResearchArtifactDeletion } from '../../storage/researchArtifactCatalog';
import { prepareConversationSessionDeletion } from '../../storage/conversationSessionDeletion';
import { subscribeLocalSourceDeletion } from '../../storage/localDataClearEvents';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { joinedHistoryTranscript } from '../joinedHistoryTranscript';
import { answerDeletionTargetForMessage } from '../answerDeletionTarget';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { ConversationDeletionContext } from '../ConversationDeletionContext';
import { conversationDeletionCopy as copy } from '../../i18n/conversationDeletionKo';

const t0 = '2026-10-05T00:00:00.000Z';
const tLater = '2026-10-05T00:00:07.000Z';

test('restored savedHistoryTranscript rows render delete controls and joinedHistoryTranscript session-start targets exact earlier session', async () => {
  const onDeleteAnswer = jest.fn();
  const onRequestDeleteSession = jest.fn();
  const restored = savedHistoryTranscript(
    [
      {
        questionId: -1,
        answerId: -2,
        row: {
          kind: 'answer',
          id: 'restored-1',
          createdAt: t0,
          answerCreatedAt: tLater,
          question: '복원 질문',
          answer: '복원 답변',
        },
      },
      {
        questionId: -3,
        answerId: -4,
        row: {
          kind: 'answer',
          id: 'photo-reply:' + 'c'.repeat(32),
          createdAt: t0,
          question: '사진 설명',
          answer: '사진 답변',
          directPhoto: true,
        },
      },
    ],
    [],
  );

  const joined = joinedHistoryTranscript(
    [
      {
        markId: -10,
        questionId: -11,
        answerId: -12,
        entry: {
          kind: 'turn',
          earlier: true,
          begins: 'session',
          conversation: { id: 'sess-old-1', version: 0 },
          row: {
            kind: 'answer',
            id: 'old-1',
            createdAt: t0,
            question: 'Q1',
            answer: 'A1',
          },
        },
      },
      {
        markId: -20,
        questionId: -21,
        answerId: -22,
        entry: {
          kind: 'turn',
          earlier: true,
          begins: 'session',
          conversation: { id: 'sess-old-2', version: 0 },
          row: {
            kind: 'answer',
            id: 'old-2',
            createdAt: tLater,
            question: 'Q2',
            answer: 'A2',
          },
        },
      },
    ],
    [],
  );

  await render(
    <ConversationDeletionContext.Provider
      value={{ onDeleteAnswer, onRequestDeleteSession }}
    >
      <ConversationTranscriptMessages
        messages={[...restored, ...joined]}
        instructions={[]}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{
          toolSourceSessionId: 'sess-current-3',
          onOpenSource: () => {},
          onLinkError: () => {},
        }}
      />
    </ConversationDeletionContext.Provider>,
  );

  expect(
    screen.getAllByLabelText(copy.answerAction).length,
  ).toBeGreaterThanOrEqual(4);
  await fireEvent.press(
    screen.getByTestId('conversation-answer-delete-restored-1'),
  );
  expect(onDeleteAnswer).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'restored-1',
      sessionId: 'sess-current-3',
      createdAt: t0,
    }),
  );

  await fireEvent.press(
    screen.getByTestId('conversation-session-start-delete-sess-old-2'),
  );
  expect(onRequestDeleteSession).toHaveBeenCalledWith('sess-old-2');
});

test('live answerCreatedAt mismatch, legacy null JSON, voice-call DB active work, and local source deletion notifications', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const conv = createConversationArtifactStorage(db);
    const research = createResearchArtifactStorage(db);
    const convGen = await conv.currentGeneration();
    const resGen = await research.currentGeneration();
    await conv.createSession('s-live', convGen);

    const notified: string[][] = [];
    const unsub = subscribeLocalSourceDeletion((_origin, ids) => {
      if (ids) notified.push([...ids]);
    });

    // 1. Live turn where DB created_at != answerCreatedAt
    await db.execute(
      `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status)
       VALUES ('live-1', 's-live', 0, '실시간 질문', ?, 'completed')`,
      [t0],
    );
    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('live-1', 's-live', ?, ?)`,
      [
        t0,
        JSON.stringify({
          id: 'live-1',
          sessionId: 's-live',
          createdAt: t0,
          answerCreatedAt: tLater,
          question: '실시간 질문',
          answer: '실시간 답변',
          status: 'complete',
        }),
      ],
    );
    await db.execute(
      `INSERT INTO conversation_completions (request_id, session_id, message_id)
       VALUES ('live-1', 's-live', 'live-1')`,
    );
    const liveTarget = answerDeletionTargetForMessage(
      {
        id: 1,
        role: 'assistant',
        content: '실시간 답변',
        retainedTurnId: 'live-1',
        answerCreatedAt: tLater,
      },
      's-live',
    );
    expect(liveTarget).toBeDefined();
    const livePrepared = await prepareSingleAnswerDeletion(
      db,
      async () => {},
      liveTarget!,
    );
    expect(livePrepared.status).toBe('ready');
    if (livePrepared.status === 'ready') {
      expect(await livePrepared.commit()).toBe('deleted');
    }

    // 2. Legacy result_json = "null" aborts safely without TypeError
    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('null-json', 's-live', ?, 'null')`,
      [t0],
    );
    await expect(
      prepareSingleAnswerDeletion(db, async () => {}, {
        id: 'null-json',
        sessionId: 's-live',
        createdAt: t0,
      }),
    ).resolves.toEqual({ status: 'unavailable' });

    // 3. Voice call blocked by active DB request
    await db.execute(
      `INSERT INTO conversation_voice_end_markers VALUES ('s-live', 'voice-end:c1', ?, 30)`,
      [t0],
    );
    await db.execute(
      `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status)
       VALUES ('active-req', 's-live', 0, '진행 중', ?, 'active')`,
      [tLater],
    );
    expect(
      await prepareVoiceCallDeletion(db, async () => {}, {
        id: 'voice-end:c1',
        sessionId: 's-live',
        createdAt: t0,
      }),
    ).toEqual({ status: 'active_work' });

    // Clear active request and verify voice call + research + session emit notifications
    await db.execute(
      "DELETE FROM conversation_requests WHERE id = 'active-req'",
    );
    const callP = await prepareVoiceCallDeletion(db, async () => {}, {
      id: 'voice-end:c1',
      sessionId: 's-live',
      createdAt: t0,
    });
    if (callP.status === 'ready') expect(await callP.commit()).toBe('deleted');

    const [resId] = await research.append(
      [
        {
          createdAt: t0,
          originFeature: 'conversation',
          originSession: null,
          providerId: 'openai',
          modelId: 'gpt-5',
          source: {
            kind: 'public_web_search',
            sources: [{ title: '조사', url: 'https://example.invalid/1' }],
            status: 'historical_snapshot',
            retrievedAt: t0,
          },
          generatedText: '조사 본문',
        },
      ],
      resGen,
    );
    const resRows = await db.execute(
      'SELECT snapshot_json FROM research_artifacts WHERE id = ?',
      [resId],
    );
    const {
      fingerprint,
    } = require('../../aiFeatures/integration/evidenceUtils');
    const resP = await prepareResearchArtifactDeletion(
      db,
      async () => {},
      resId,
      fingerprint(resRows.rows[0]!.snapshot_json),
    );
    if (resP.status === 'ready') expect(await resP.commit()).toBe('deleted');

    const sessP = await prepareConversationSessionDeletion(
      db,
      async () => {},
      's-live',
    );
    if (sessP.status === 'ready') expect(await sessP.commit()).toBe('deleted');

    unsub();
    expect(notified.flat()).toEqual(
      expect.arrayContaining(['live-1', 'voice-end:c1', `research-${resId}`]),
    );
  });
});
