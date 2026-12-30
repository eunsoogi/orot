import { liveSpokenSaveCall } from '../testSupport/liveSpokenSaveCall';
import { waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { createConversationMemorySwitch } from '../../storage/conversationMemorySwitch';

const tool = ids.changes;
const statement = '저는 아침마다 혈압약 5mg을 먹어요.';
const request = `${statement} 이거 기억해 줘`;
type Call = Parameters<Parameters<typeof liveSpokenSaveCall>[0]>[0];
const settles = (call: Call, ...statuses: string[]) =>
  waitFor(() =>
    expect(call.results()).toEqual(statuses.map(status => ({ tool, status }))),
  );
const texts = async (call: Call) =>
  (await call.saved()).map(({ text }) => text);

let alert: jest.SpyInstance;
beforeEach(() => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  // Nothing on a call is asked, on screen or aloud.
  expect(alert).not.toHaveBeenCalled();
  alert.mockRestore();
});

test.each([
  ['a fact said in passing', statement],
  ['a request to remember', request],
])('a call keeps %s at once and writes it into its text', (_, said) =>
  liveSpokenSaveCall(async call => {
    await call.say(said);
    // The model hears the words; it does not copy the app's punctuation.
    await call.change({ from: '아침마다 혈압약 5mg을 먹어요' }, 'first');
    await settles(call, 'saved');
    expect(await texts(call)).toEqual(['아침마다 혈압약 5mg을 먹어요']);
    expect(await call.lines()).toEqual(['memory save done']);
  }),
);

test('a call with the older voice consent keeps it too', () =>
  liveSpokenSaveCall(async call => {
    await call.say(request);
    await call.change({ from: statement }, 'first');
    await settles(call, 'saved');
    expect(await texts(call)).toEqual([statement]);
  }, 'common-tools-v3'));

test('an earlier statement of the same call is kept from its own line', () =>
  liveSpokenSaveCall(async call => {
    await call.say(statement, 'observed-1');
    await call.say('방금 말한 거 기억해 줘', 'observed-3');
    await call.change({ from: statement }, 'first');
    await settles(call, 'saved');
    expect(await texts(call)).toEqual([statement]);
  }));

test('a call changes and removes a memory at once', () =>
  liveSpokenSaveCall(async call => {
    const more = '이제 혈압약을 10mg 먹어요.';
    await call.say(statement, 'observed-1');
    await call.change({ from: statement }, 'first');
    await settles(call, 'saved');
    await call.say(more, 'observed-3');
    await call.change(
      { action: 'change', target: '혈압약', from: more },
      'second',
    );
    await settles(call, 'saved', 'saved');
    expect(await texts(call)).toEqual([more]);
    await call.say('그 혈압약은 끊었으니까 잊어 줘.', 'observed-5');
    await call.change({ action: 'forget', target: '혈압약' }, 'third');
    await settles(call, 'saved', 'saved', 'saved');
    expect(await texts(call)).toEqual([]);
    expect(await call.lines()).toEqual([
      'memory save done',
      'memory change done',
      'memory forget done',
    ]);
  }));

test.each([
  ['words the user never said', request, '저는 매일 저녁에 수영을 해요'],
  ['no transcript', undefined, statement],
])('a call keeps nothing for %s', (_, said, from) =>
  liveSpokenSaveCall(async call => {
    if (said) await call.say(said);
    await call.change({ from }, 'first');
    await settles(call, 'not_saved');
    expect(await call.saved()).toEqual([]);
  }),
);

test('a call keeps nothing that the user refused', () =>
  liveSpokenSaveCall(async call => {
    await call.say(`${statement} 이건 기억하지 마`);
    await call.change({ from: statement }, 'first');
    await settles(call, 'not_saved');
    expect(call.writes).toEqual([]);
  }));

test('the own words are kept when the model changes a detail', () =>
  liveSpokenSaveCall(async call => {
    await call.say(statement);
    await call.change(
      { from: statement, text: '저는 아침마다 혈압약 50mg을 먹어요.' },
      'first',
    );
    await settles(call, 'saved');
    expect(await texts(call)).toEqual([statement]);
  }));

test('with the switch off a call keeps only what the user asks to keep', () =>
  liveSpokenSaveCall(async call => {
    await createConversationMemorySwitch(call.database).revoke();
    await call.say(statement);
    await call.change({ from: statement }, 'first');
    await settles(call, 'nothing_to_save');
    expect(await call.saved()).toEqual([]);
    expect(await call.lines()).toEqual([]);
    await call.say('방금 말한 거 기억해 줘', 'observed-3');
    await call.change({ from: statement }, 'second');
    await settles(call, 'nothing_to_save', 'saved');
    expect(await texts(call)).toEqual([statement]);
  }));

test('a change that cannot be stored says so and leaves what was there', () =>
  liveSpokenSaveCall(async call => {
    await call.say(statement);
    await call.database.execute(
      "CREATE TRIGGER refuse_note BEFORE INSERT ON manual_history_entries BEGIN SELECT RAISE(ABORT, 'synthetic'); END",
    );
    await call.change({ from: statement }, 'first');
    await settles(call, 'not_saved');
    expect(await call.saved()).toEqual([]);
    expect(await call.lines()).toEqual(['memory save failed']);
  }));
