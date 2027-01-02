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
      await call.say('기억 전부 지워 줘.', 'line-1');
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

test('a call keeps a manager statement only when asked to remember it', () =>
  liveSpokenSaveCall(async call => {
    const boss = '팀장님이 당뇨가 있으세요.';
    await call.say(boss, 'observed-1');
    await call.change({ from: boss, text: boss }, 'first');
    await settles(call, 'nothing_to_save');
    expect(await call.saved()).toEqual([]);
    await call.say(`${boss} 기억해 줘`, 'observed-2');
    await call.change({ from: boss, text: boss }, 'second');
    await settles(call, 'nothing_to_save', 'saved');
    expect((await call.saved()).map(({ text }) => text)).toEqual([boss]);
  }));

test('a call blocks an ambiguous medicine edit before clarification and saves as memory', () =>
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
    await emitAssistant(call.callId, '어떤 약을 안 드시게 됐나요?', 'a-3');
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
  }));
