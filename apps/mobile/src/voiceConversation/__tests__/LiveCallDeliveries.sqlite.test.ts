import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../testSupport/allowedLiveReads';
import { waitFor } from '@testing-library/react-native';
import {
  openCall,
  partsOf,
} from '../../aiFeatures/integration/testSupport/callOverAnswers';
import { spoken } from '../../aiFeatures/integration/testSupport/savedCallFixture';
import { captureConversationVoiceEnd } from '../../ragConversation/captureConversationVoiceEnd';
import { answersBefore } from '../../storage/testSupport/closedAnswers';
import { givenToCall } from '../liveCallDeliveries';

type F = Awaited<ReturnType<typeof answersBefore>>;
async function withAnswers(run: (f: F) => Promise<void>) {
  const f = await answersBefore('cited record edited');
  try {
    await run(f);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
}
const deliveries = async (f: F) =>
  (
    await f.db.execute(
      'SELECT id, from_order, from_part FROM conversation_voice_deliveries ORDER BY from_order',
    )
  ).rows;
const said = async (f: F, marker: string) =>
  spoken(await partsOf(f, marker)).map(([, text]) => text);

test('the sources are stored before the result leaves the app', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    let atHandover: unknown;
    call.bridge.settleLiveCommonConversationResult.mockImplementation(
      async () => {
        atHandover = (
          await f.db.execute(
            "SELECT record_kind, record_id, revision FROM conversation_voice_delivery_sources WHERE record_kind = 'generated_conversation'",
          )
        ).rows;
        return true;
      },
    );
    await call.user('질문');
    await call.readAnswer('ANSWER-NEAR');
    expect(atHandover).toEqual([
      {
        record_kind: 'generated_conversation',
        record_id: 'near',
        revision: expect.any(String),
      },
    ]);
    // The rows bind to the call only when it is saved.
    expect(await deliveries(f)).toMatchObject([
      { from_order: 2, from_part: null },
    ]);
    await call.assistant('답');
    await call.hangUp();
    expect(await deliveries(f)).toMatchObject([
      { from_order: 2, from_part: 1 },
    ]);
  }));

test('words that the assistant was already saying go with the answer', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    await call.user('인사');
    await call.assistant('안녕하세요');
    await call.user('지난 답을 읽어 줘');
    await call.assistant('잠깐만요. ');
    await call.readAnswer('ANSWER-NEAR');
    await call.assistant('칠십이였어요.');
    await call.user('그럼 칠십이네요');
    await call.hangUp();
    await f.closeNow();
    expect(await said(f, call.marker)).toEqual([
      '인사',
      '안녕하세요',
      '지난 답을 읽어 줘',
    ]);
  }));

test('the first closed result decides; an open one before it does not', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    await call.user('첫 질문');
    await call.readAnswer('ANSWER-FAR');
    await call.assistant('첫 답');
    await call.user('둘째 질문');
    await call.readAnswer('ANSWER-NEAR');
    await call.assistant('둘째 답');
    await call.hangUp();
    expect(await deliveries(f)).toHaveLength(2);
    await f.closeNow();
    expect(await said(f, call.marker)).toEqual([
      '첫 질문',
      '첫 답',
      '둘째 질문',
    ]);
  }));

test('an unknown position counts as the start of the call', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    await call.user('질문');
    call.bridge.readLiveCallCaptions.mockRejectedValueOnce(new Error('gone'));
    await call.readAnswer('ANSWER-NEAR');
    await call.assistant('답');
    await call.hangUp();
    expect(await said(f, call.marker)).toEqual(['질문', '답']);
    await f.closeNow();
    expect(await said(f, call.marker)).toEqual([]);
  }));

test('a health period given to a call is stored as the period', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    await call.user('이번 주 심박수 알려 줘');
    await call.read('request', 'local-health-context', {
      topics: ['measurements'],
      days: 7,
    });
    const { rows } = await f.db.execute(
      'SELECT topic, from_key, to_key FROM conversation_voice_delivery_periods',
    );
    expect(rows).toEqual([
      expect.objectContaining({ topic: 'measurements:empty' }),
    ]);
    await call.hangUp();
  }));

test('a result whose sources cannot be stored is still given to the call', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    jest
      .spyOn(f.storage, 'recordVoiceDelivery')
      .mockRejectedValueOnce(new Error('disk'));
    await call.user('질문');
    expect(await call.readAnswer('ANSWER-NEAR')).toContain('ANSWER-NEAR-TEXT');
    await call.assistant('답');
    expect(givenToCall(call.callId)).toBeUndefined();
    // One stored result later does not make up for the missing one.
    await call.readAnswer('ANSWER-FAR');
    expect(givenToCall(call.callId)).toBeUndefined();
    const save = jest.fn(async (..._args: unknown[]) => {});
    const session = { id: 1, createdAt: 'x', messages: [] };
    await captureConversationVoiceEnd({
      valid: () => true,
      activeId: () => 1,
      find: () => session as never,
      voiceOwners: new Map(),
      save,
    })(1, call.callId)!({ callId: call.callId, durationSeconds: 1 });
    expect(save.mock.calls[0]![4]).toHaveProperty('voiceDeliveries', undefined);
    await call.hangUp(null);
    expect(await said(f, call.marker)).toEqual(['질문']);
  }));

test('a result that never left the app leaves no record', () =>
  withAnswers(async f => {
    const call = await openCall(f);
    call.bridge.claimLiveCommonConversationResult.mockReturnValue(false);
    const recorded = jest.spyOn(f.storage, 'recordVoiceDelivery');
    const discarded = jest.spyOn(f.storage, 'discardVoiceDelivery');
    await call.user('질문');
    await call.send('request', 'local-conversation-artifacts', {
      query: 'ANSWER-NEAR',
    });
    await waitFor(() => expect(discarded).toHaveBeenCalledTimes(1));
    await discarded.mock.results[0]!.value;
    expect(recorded).toHaveBeenCalledTimes(1);
    expect(await deliveries(f)).toEqual([]);
    expect(givenToCall(call.callId)).toEqual([]);
    await call.assistant('찾지 못했어요');
    await call.hangUp();
    await f.closeNow();
    expect(await said(f, call.marker)).toEqual(['질문', '찾지 못했어요']);
  }));
