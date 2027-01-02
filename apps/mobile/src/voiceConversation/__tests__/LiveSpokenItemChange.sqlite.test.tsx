import '../../../test-support/mocks/localE5Backend';
import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { mockServices } from '../testSupport/mockLiveSaveServices';
import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { save as saveSource } from '../../memory/testSupport/syntheticSources';
import {
  addAppointment,
  addMeal,
  localTime,
} from '../../storage/testSupport/conversationRecords';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';

const note = '봄마다 꽃가루 알레르기가 있어요.';
type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const settles = (call: Call, ...statuses: string[]) =>
  waitFor(() =>
    expect(
      (call.results() as { tool: string; status: string }[])
        .filter(({ tool }) => tool === ids.changes)
        .map(({ status }) => status),
    ).toEqual(statuses),
  );
const keepNote = ({ database }: Call) =>
  earlierConversationNote(database, {
    requestId: 'a',
    sessionId: 'elsewhere',
    text: note,
    kind: 'record',
  });
const removeIt = '그거 지워 줘.';

test('a request that names nothing leaves an item that the call did not show', () =>
  liveSpokenSaveCall(async call => {
    await keepNote(call);
    await call.say(removeIt);
    await call.change(
      { action: 'forget', item: 'record', target: '꽃가루' },
      'first',
    );
    await settles(call, 'not_saved');
    expect(await call.lines()).toEqual(['record forget failed unclear']);
    expect((await call.saved()).map(({ text }) => text)).toEqual([note]);
  }));

test('a voice tool leaves an unnamed statement alone and uses the next name', () =>
  liveSpokenSaveCall(async call => {
    const statement = '이제 그 약은 안 먹어요.';
    await call.say(statement, 'observed-1');
    await call.change(
      { from: statement, text: '이제 아스피린을 먹어요.' },
      'first',
    );
    await settles(call, 'nothing_to_save');
    expect(await call.lines()).toEqual([]);
    expect(await call.saved()).toEqual([]);
    await act(async () => {
      DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
        callId: call.callId,
        itemId: 'observed-2',
        role: 'assistant',
        text: '어떤 약인지 알려 주시겠어요?',
      });
    });
    await call.say('혈압약이요.', 'observed-3');
    await call.change(
      { from: statement, text: '이제 혈압약을 먹어요.' },
      'second',
    );
    await settles(call, 'nothing_to_save', 'saved');
    expect(await call.lines()).toEqual(['memory save done']);
    expect((await call.saved()).map(({ text }) => text)).toEqual([
      '이제 혈압약은 안 먹어요.',
    ]);
  }));

test('it removes at once what the call looked up', () =>
  liveSpokenSaveCall(async call => {
    mockServices.reviewRead.mockImplementation(
      async ({ current, request }) => ({
        status: 'allowed',
        current,
        request,
      }),
    );
    await keepNote(call);
    // The app's own lookups and writes over the database of this call.
    const { openAiFeatureLocalData } = jest.requireActual<
      typeof import('../../aiFeatures/integration/localData')
    >('../../aiFeatures/integration/localData');
    mockServices.openData.mockResolvedValue({
      ...(await openAiFeatureLocalData()),
      rag: localData([]).data.rag,
      borrowLiveHealthProof: () => ({
        current: () => true,
        beforeDispatch: () => () => {},
        dispose: () => {},
      }),
    });
    await call.say('꽃가루 얘기 기록해 둔 거 있어?', 'observed-1');
    await call.ask(ids.records, { query: '꽃가루' }, 'first');
    await waitFor(() => expect(call.results()).toHaveLength(1));
    const [found] = call.results();
    const target = /"evidenceId":"([^"]+)"/u.exec(
      JSON.stringify(found).replace(/\\+"/gu, '"'),
    )?.[1];
    expect(target).toBeDefined();
    await call.say(removeIt, 'observed-3');
    await call.change({ action: 'forget', item: 'record', target }, 'second');
    await settles(call, 'saved');
    expect(await call.lines()).toEqual(['record forget done']);
    expect(await call.saved()).toEqual([]);
  }));

test('a call keeps similar facts apart and removes none for another', () =>
  liveSpokenSaveCall(async call => {
    const facts = [
      '로수바스타틴 5mg을 먹어요.',
      '로바스타틴 5mg을 먹어요.',
      '로바스타틴 5g을 먹어요.',
      '당뇨는 없어요.',
    ];
    const statuses: string[] = [];
    const settled = async (status: string) => {
      statuses.push(status);
      await settles(call, ...statuses);
    };
    for (const [index, fact] of facts.entries()) {
      await call.say(`저는 ${fact}`, `observed-${index * 2 + 1}`);
      // The first sentence is right. Then the model mistakes each for another.
      const text = ['', facts[0], facts[1], '당뇨가 있어요.'][index] || fact;
      await call.change({ from: fact, text }, `save-${index}`);
      await settled('saved');
    }
    const kept = [facts[0]!, ...facts.slice(1).map(fact => `저는 ${fact}`)];
    const texts = async () => (await call.saved()).map(({ text }) => text);
    expect((await texts()).sort()).toEqual(kept.sort());
    await call.say('심바스타틴 기억 지워 줘.', 'observed-9');
    await call.change({ action: 'forget', target: '로수바스타틴' }, 'forget');
    await settled('not_saved');
    expect((await texts()).sort()).toEqual(kept);
    expect((await call.lines()).at(-1)).toBe('memory forget failed unclear');
  }));

test('a call knows the only illness that fits by another name, and a friend on request', () =>
  liveSpokenSaveCall(async call => {
    const own = '저는 갑상선염이 있어요.';
    await call.say(own, 'observed-1');
    await call.change({ from: own, text: own }, 'first');
    await settles(call, 'saved');
    await call.say('하시모토 갑상선염 기억 지워 줘.', 'observed-3');
    await call.change(
      { action: 'forget', target: '하시모토 갑상선염' },
      'second',
    );
    await settles(call, 'saved', 'saved');
    expect(await call.saved()).toEqual([]);
    const friend = '친구가 새우 알레르기가 있어.';
    await call.say(`${friend} 기억해 줘`, 'observed-5');
    await call.change({ from: friend, text: friend }, 'third');
    await settles(call, 'saved', 'saved', 'saved');
    expect((await call.saved()).map(({ text }) => text)).toEqual([friend]);
  }));

test('a call corrects an appointment and a meal at once', () =>
  liveSpokenSaveCall(async call => {
    const { database } = call;
    await addAppointment(database, '서울내과', localTime(3, 10).at);
    await addMeal(database, ['김치찌개', '밥'], localTime(-1, 12).at);
    const later = '서울내과 예약을 오후 3시로 바꿔 줘.';
    await call.say(later, 'observed-1');
    await call.change(
      {
        action: 'change',
        item: 'record',
        target: '서울내과',
        from: later,
        text: localTime(3, 15).written,
      },
      'first',
    );
    await settles(call, 'saved');
    const dish = '김치찌개를 된장찌개로 고쳐 줘.';
    await call.say(dish, 'observed-3');
    await call.change(
      {
        action: 'change',
        item: 'record',
        target: '김치찌개',
        from: dish,
        text: '된장찌개, 밥',
      },
      'second',
    );
    await settles(call, 'saved', 'saved');
    expect(await call.lines()).toEqual([
      'record change done',
      'record change done',
    ]);
    const stored = async (table: string) =>
      String(
        (await database.execute(`SELECT payload_json FROM ${table}`)).rows[0]
          .payload_json,
      );
    expect(JSON.parse(await stored('appointments')).effectiveAt).toBe(
      localTime(3, 15).at,
    );
    expect(await stored('meal_entries')).toContain('된장찌개');
  }));

test.each([
  ['recording', '그 녹음 지워 줘.'],
  ['document', '그 문서 지워 줘.'],
] as const)('a call leaves a %s and says so in its text', (kind, words) =>
  liveSpokenSaveCall(async call => {
    const id = await saveSource(call.database, kind);
    await call.say(words);
    await call.change({ action: 'forget', item: kind }, 'first');
    await settles(call, 'not_saved');
    expect(await call.lines()).toEqual([`record forget failed ${kind}`]);
    const { rows } = await call.database.execute(
      'SELECT id FROM source_records',
    );
    expect(rows.map(row => row.id)).toEqual([id]);
  }),
);
