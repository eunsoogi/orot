import '../../../test-support/mocks/localE5Backend';
import { act } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';

test('different challenges reuse one utterance, and the next utterance can delete another item', async () => {
  await liveSpokenSaveCall(async call => {
    const diagnosis = '당뇨가 있어요';
    const treatment = '당뇨약을 먹어요';
    for (const [index, text] of [diagnosis, treatment].entries())
      await earlierConversationNote(call.database, {
        text,
        sessionId: 'elsewhere',
        requestId: `seed-${index}`,
      });
    await call.say('당뇨 기억 지워 줘.', 'utterance-one');
    await call.change({ action: 'forget', target: '당뇨' }, 'challenge-one');
    await call.change({ action: 'forget', target: diagnosis }, 'challenge-two');
    await call.change({ action: 'forget', target: '당뇨' }, 'repeat-challenge');
    expect((await call.saved()).map(({ text }) => text)).toEqual([treatment]);
    expect(await call.lines()).toEqual(['memory forget done']);
    await call.say('당뇨약 기억 지워 줘.', 'utterance-two');
    await call.change(
      { action: 'forget', target: '당뇨약' },
      'challenge-three',
    );
    expect(await call.saved()).toEqual([]);
    expect(await call.lines()).toEqual([
      'memory forget done',
      'memory forget done',
    ]);
  }, 'common-tools-v6');
});

test.each([
  ['어떤 약인지 알려 주시겠어요?', '혈압약이요', true],
  ['가족분은 어떤 약을 드시나요?', '혈압약이요', false],
  ['여행할 도시 이름을 알려 주세요.', '부산이요', false],
] as const)(
  'the spoken answer to %s keeps its own subject',
  async (question, name, clarifies) => {
    await liveSpokenSaveCall(async call => {
      const text = '혈압약을 먹어요';
      await earlierConversationNote(call.database, {
        text,
        sessionId: 'elsewhere',
        requestId: 'earlier',
      });
      await call.say('이제 그 약은 안 먹어요', 'earlier-user');
      await act(async () => {
        DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
          callId: call.callId,
          role: 'assistant',
          itemId: 'assistant-question',
          text: question,
        });
      });
      await call.say(name, 'answering-user');
      await call.change({ from: name }, 'answer-challenge');
      const stored = (await call.saved()).map(note => note.text);
      if (clarifies) expect(stored).toEqual(['이제 혈압약은 안 먹어요']);
      else expect(stored).toEqual([text]);
    }, 'common-tools-v6');
  },
);
