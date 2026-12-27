import { createDailyReportIdentity } from '@orot/domain';
import {
  minute,
  modelA,
  modelB,
  photoReplyId,
  signal,
} from '../../../storage/testSupport/joinedConversationFixture';
import {
  answerText,
  card,
  createdAt,
  read,
  savedLayout,
  start,
  withFixture,
  type Fixture,
} from '../testSupport/joinedHistoryFixture';

const earlier = {
  conversation: { id: 'selected', version: 0 },
  earlier: true,
  begins: 'conversation',
};
const authorize = { current: () => true, signal };
const report = createDailyReportIdentity('2026-01-01', 'UTC');
const captions = {
  callId: 'live-1-1',
  status: 'observed_incomplete',
  lines: [{ order: 1, role: 'user', text: 'Synthetic caption' }],
};
// Each kind of stored row, written by the storage call the app uses for it.
const shown: [string, (f: Fixture) => Promise<unknown>, object][] = [
  [
    'a complete answer with its citations',
    f =>
      f.save('row', {
        createdAt,
        sources: [f.external],
        citations: [f.external.reference],
      }),
    {
      kind: 'turn',
      row: {
        kind: 'answer',
        createdAt,
        savedCitations: [expect.anything()],
        archivedCitationTarget: {
          sessionId: 'selected',
          sessionVersion: 0,
          turnId: 'row',
          createdAt,
        },
      },
    },
  ],
  [
    'a complete answer with its saved layout',
    f =>
      f.save('row', {
        createdAt,
        answer: answerText,
        archivedA2UILayout: savedLayout(),
      }),
    {
      kind: 'turn',
      row: {
        kind: 'answer',
        createdAt,
        answer: answerText,
        archivedA2UIPresentation: { component: 'Column' },
      },
    },
  ],
  [
    'a partial answer',
    f => f.save('row', { createdAt, status: 'partial' }),
    { kind: 'turn', row: { kind: 'answer', createdAt, partial: true } },
  ],
  [
    'an interrupted question without an answer',
    async f => {
      await start(f, 'row');
      await f.storage.interruptRequest(
        'row',
        'selected',
        0,
        'interrupted',
        'process-interrupted',
      );
    },
    {
      kind: 'turn',
      row: {
        kind: 'interrupted',
        createdAt,
        question: 'Synthetic question',
        interruptionReason: 'process-interrupted',
      },
    },
  ],
  [
    'an answer to direct photos',
    f =>
      f.storage.writeDirectPhotoReply(
        'selected',
        0,
        {
          id: photoReplyId('1'),
          createdAt,
          submittedAt: minute(4),
          text: 'Synthetic photo answer',
          authoredCaption: 'Synthetic caption',
          photoCount: 3,
        },
        () => true,
      ),
    {
      kind: 'turn',
      photoCount: 3,
      row: {
        kind: 'answer',
        createdAt,
        directPhoto: true,
        question: 'Synthetic caption',
        answer: 'Synthetic photo answer',
        delivery: { submittedAt: minute(4) },
      },
    },
  ],
  [
    'a question whose answer was removed',
    async f => {
      await f.database.execute(
        "INSERT INTO conversation_deleted_artifacts (id) VALUES ('row')",
      );
      await f.database.execute(
        "INSERT INTO conversation_removed_material_questions (id, session_id, generation, created_at, question) SELECT 'row', id, generation, ?, 'Synthetic question' FROM conversation_artifact_sessions WHERE id = 'selected'",
        [createdAt],
      );
    },
    {
      kind: 'turn',
      row: { kind: 'authored', createdAt, question: 'Synthetic question' },
    },
  ],
  [
    'a reviewed opening without a full answer',
    async f => {
      await start(f, 'row');
      await f.storage.writeReviewedOpening({
        id: 'row',
        sessionId: 'selected',
        version: 0,
        createdAt,
        opening: { callId: 'call', text: 'Synthetic opening.' },
        ...authorize,
      });
      await f.storage.interruptRequest('row', 'selected', 0, 'interrupted');
    },
    {
      kind: 'turn',
      row: {
        kind: 'opening',
        createdAt,
        initialResponse: { text: 'Synthetic opening.' },
      },
    },
  ],
  [
    'a follow-up question the app asked itself',
    async f => {
      await start(f, 'row');
      await f.storage.completeLocalClarification({
        id: 'row',
        sessionId: 'selected',
        version: 0,
        question: 'Synthetic question',
        createdAt,
        display: {},
        ...authorize,
      });
    },
    { kind: 'turn', row: { kind: 'answer', createdAt } },
  ],
  [
    'the end of a voice call and its captions',
    f =>
      card(
        f,
        'voice-end:live-1-1',
        { kind: 'voice_end', durationSeconds: 7 },
        { observedVoiceCaptions: captions, captionWriteCurrent: () => true },
      ),
    {
      kind: 'card',
      card: {
        createdAt,
        task: { kind: 'voice_end', durationSeconds: 7 },
        hasObservedVoiceCaptions: true,
      },
    },
  ],
  [
    'a Daily Summary card',
    f =>
      card(f, 'daily-report:2026-01-01', {
        kind: 'daily_report',
        identity: report,
        reminder: true,
      }),
    {
      kind: 'card',
      card: { createdAt, task: { kind: 'daily_report', reminder: true } },
    },
  ],
];
test.each(shown)('an earlier conversation shows %s', (_name, seed, expected) =>
  withFixture(async f => {
    await seed(f);
    await f.storage.continuousSession(modelA, 'epoch-a', minute(9), signal);
    await f.storage.continuousSession(modelB, 'epoch-b', minute(9), signal);
    const { entries, nextCursor } = await read(f);
    expect(nextCursor).toBeNull();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ ...earlier, ...expected });
    const [entry] = entries;
    // The entry names the conversation that owns the captions.
    if (entry?.kind === 'card' && entry.card.hasObservedVoiceCaptions)
      expect(
        await f.storage.readObservedVoiceCaptions(
          entry.conversation.id,
          entry.conversation.version,
          entry.card.id,
        ),
      ).toEqual(captions);
  }),
);
