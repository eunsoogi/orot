import '../../../test-support/mocks/localE5Backend';
import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';

type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const settles = (call: Call, ...statuses: string[]) =>
  waitFor(() =>
    expect(
      (call.results() as { tool: string; status: string }[])
        .filter(({ tool }) => tool === ids.changes)
        .map(({ status }) => status),
    ).toEqual(statuses),
  );
const emitAssistant = (callId: string, text: string, itemId = 'observed-2') =>
  act(async () => {
    DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
      callId,
      itemId,
      role: 'assistant',
      text,
    });
  });
const notes = [
  '수박',
  '복숭아',
  '참외',
  '아몬드',
  '당근',
  '바나나',
  '옥수수',
  '파인애플',
  '멜론',
  '딸기',
].map(fruit => `저는 ${fruit}에 알레르기가 있어요.`);

test.each([false, true])(
  'a call stops at eight deletions per utterance and notes the limit once (reversed: %s)',
  reverse =>
    liveSpokenSaveCall(async call => {
      const ordered = reverse ? [...notes].reverse() : notes;
      for (const [index, note] of ordered.entries()) {
        await call.say(note, `seed-${index}`);
        await call.change({ from: note, text: note }, `save-${index}`);
        await waitFor(() => expect(call.results()).toHaveLength(index + 1));
      }
      expect(await call.saved()).toHaveLength(10);
      await call.say('기억 전부 지워 줘.', 'line-0');
      const expected: string[] = Array(10).fill('saved');
      for (const [index, note] of ordered.entries()) {
        await call.change(
          { action: 'forget', item: 'memory', target: note },
          `del-${index}`,
        );
        expected.push(index < 8 ? 'saved' : 'nothing_to_save');
        await settles(call, ...expected);
      }
      expect((await call.saved()).map(({ text }) => text).sort()).toEqual(
        ordered.slice(8).sort(),
      );
      const { rows } = await call.database.execute(
        "SELECT item_kind FROM conversation_changes WHERE item_kind = 'change_limit_notice'",
      );
      expect(rows).toHaveLength(1);
      await call.say('나머지 기억 전부 지워 줘.', 'line-1');
      for (const [index, note] of ordered.slice(8).entries()) {
        await call.change(
          { action: 'forget', item: 'memory', target: note },
          `next-${index}`,
        );
        expected.push('saved');
        await settles(call, ...expected);
      }
      expect(await call.saved()).toEqual([]);
      const notices = await call.database.execute(
        "SELECT item_kind FROM conversation_changes WHERE item_kind = 'change_limit_notice'",
      );
      expect(notices.rows).toHaveLength(1);
    }),
);

test('a call isolates memory vs record kind in comma-joined deletions', () =>
  liveSpokenSaveCall(async call => {
    const diabetes = '당뇨가 있어요';
    const asthma = '천식이 있어요';
    await call.say(diabetes, 'seed-d');
    await call.change({ from: diabetes, text: diabetes }, 'save-d');
    await call.say(asthma, 'seed-a');
    await call.change({ from: asthma, text: asthma, item: 'record' }, 'save-a');
    await settles(call, 'saved', 'saved');
    await call.say('당뇨 기록 지워 줘, 천식 기억 지워 줘.', 'wrong-q');
    await call.change(
      { action: 'forget', item: 'memory', target: diabetes },
      'w-1',
    );
    await call.change(
      { action: 'forget', item: 'record', target: asthma },
      'w-2',
    );
    await settles(call, 'saved', 'saved', 'not_saved', 'not_saved');
    expect((await call.saved()).map(({ text }) => text).sort()).toEqual(
      [diabetes, asthma].sort(),
    );
    await call.say('당뇨 기억 지워 줘, 천식 기록 지워 줘.', 'right-q');
    await call.change(
      { action: 'forget', item: 'memory', target: diabetes },
      'r-1',
    );
    await call.change(
      { action: 'forget', item: 'record', target: asthma },
      'r-2',
    );
    await settles(
      call,
      'saved',
      'saved',
      'not_saved',
      'not_saved',
      'saved',
      'saved',
    );
    expect(await call.saved()).toEqual([]);
  }));

test.each([
  '우리 부서 김 과장이 천식이 있어요.',
  '우리 회사 김 이사는 당뇨가 있어요.',
  '우리 회사 사장이 당뇨가 있어요.',
  '우리 회사 대표가 당뇨가 있어요.',
  '우리 회사 대표가 천식이 있어요.',
])('a call keeps %s only when asked to remember it', boss =>
  liveSpokenSaveCall(async call => {
    await call.say(boss, 'observed-1');
    await call.change({ from: boss, text: boss }, 'first');
    await settles(call, 'nothing_to_save');
    expect(await call.saved()).toEqual([]);
    await call.say(`${boss} 기억해 줘`, 'observed-2');
    await call.change({ from: boss, text: boss }, 'second');
    await settles(call, 'nothing_to_save', 'saved');
    expect((await call.saved()).map(({ text }) => text)).toEqual([boss]);
  }),
);

test.each([false, true])(
  'same-utterance caption refinements keep the eight-deletion cap (mid-batch: %s)',
  midBatch =>
    liveSpokenSaveCall(async call => {
      for (const [index, note] of notes.entries()) {
        await call.say(note, `seed-${index}`);
        await call.change({ from: note, text: note }, `save-${index}`);
        await waitFor(() => expect(call.results()).toHaveLength(index + 1));
      }
      await call.say('기억 전부 지워 줘', 'line-0');
      const expected: string[] = Array(10).fill('saved');
      const before = midBatch ? 4 : 8;
      for (const [index, note] of notes.slice(0, before).entries()) {
        await call.change(
          { action: 'forget', item: 'memory', target: note },
          `d-${index}`,
        );
        expected.push('saved');
        await settles(call, ...expected);
      }
      for (const [s, suffix] of (midBatch
        ? ['.']
        : ['.', '。', ' ', ',', '!']
      ).entries()) {
        await call.say(`기억 전부 지워 줘${suffix}`, 'line-0');
        for (const [i, note] of notes.slice(before).entries()) {
          await call.change(
            { action: 'forget', item: 'memory', target: note },
            `u-${s}-${i}`,
          );
          expected.push(
            midBatch && before + i < 8 ? 'saved' : 'nothing_to_save',
          );
          await settles(call, ...expected);
        }
      }
      expect((await call.saved()).map(({ text }) => text).sort()).toEqual(
        notes.slice(8).sort(),
      );
      const notices = await call.database.execute(
        "SELECT item_kind FROM conversation_changes WHERE item_kind = 'change_limit_notice'",
      );
      expect(notices.rows).toHaveLength(1);
      await call.say('기억 전부 지워 줘', 'observed-3');
      for (const [index, note] of notes.slice(8).entries()) {
        await call.change(
          { action: 'forget', item: 'memory', target: note },
          `next-${index}`,
        );
        expected.push('saved');
        await settles(call, ...expected);
      }
      expect(await call.saved()).toEqual([]);
    }),
);

test.each([
  '어떤 약을 안 드시게 됐나요?',
  '중단하신 약의 이름이 뭔가요?',
  '복용을 중단하신 약은 무엇인가요?',
])(
  'a call blocks an ambiguous medicine edit before %s and saves as memory',
  asks =>
    liveSpokenSaveCall(async call => {
      const bp = '혈압약을 먹어요.';
      const aspirin = '아스피린을 먹어요.';
      await call.say(bp, 's-1');
      await call.change({ from: bp, text: bp }, 'c-1');
      await settles(call, 'saved');
      await call.say(aspirin, 's-2');
      await call.change({ from: aspirin, text: aspirin }, 'c-2');
      await settles(call, 'saved', 'saved');
      const statement = '이제 그 약은 안 먹어요.';
      await call.say(statement, 's-3');
      await call.change(
        {
          action: 'change',
          item: 'memory',
          target: bp,
          from: statement,
          text: '이제 혈압약은 안 먹어요.',
        },
        'c-3',
      );
      await settles(call, 'saved', 'saved', 'nothing_to_save');
      expect((await call.saved()).map(({ text }) => text).sort()).toEqual(
        [aspirin, bp].sort(),
      );
      await emitAssistant(call.callId, asks, 'a-3');
      await call.say('아스피린이요.', 's-4');
      await call.change(
        {
          action: 'save',
          item: 'record',
          from: '아스피린이요.',
          text: '이제 아스피린은 안 먹어요.',
        },
        'c-4',
      );
      await settles(call, 'saved', 'saved', 'nothing_to_save', 'saved');
      expect((await call.saved()).map(({ text }) => text).sort()).toEqual(
        ['이제 아스피린은 안 먹어요.', bp].sort(),
      );
      expect((await call.lines()).at(-1)).toBe('memory change done');
    }),
);
