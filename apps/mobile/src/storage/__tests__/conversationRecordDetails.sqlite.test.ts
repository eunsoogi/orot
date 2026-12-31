import { AppointmentSchema } from '@orot/domain';
import { readMeal } from '@orot/storage';
import { subscribeChangedRecords } from '../conversationChangeEvents';
import { undoConversationChange } from '../conversationChangeLines';
import {
  change,
  conversationChangeFixture,
} from '../testSupport/conversationChangeFixture';
import {
  addAppointment,
  addMeal,
  localTime,
} from '../testSupport/conversationRecords';

let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
let changed: string[];
let stop: () => void;
beforeEach(async () => {
  f = await conversationChangeFixture();
  changed = [];
  stop = subscribeChangedRecords(kind => changed.push(kind));
});
afterEach(() => {
  stop();
  f.close();
});

const before = localTime(3, 10);
/** What the Visits screen reads. */
const visit = async () => {
  const { rows } = await f.database.execute(
    'SELECT payload_json FROM appointments',
  );
  const { effectiveAt, endsAt, clinicLabel, note } = AppointmentSchema.parse(
    JSON.parse(String(rows[0].payload_json)),
  );
  return { effectiveAt, endsAt, clinicLabel, note };
};
const dishes = async (id: string) =>
  (await readMeal(f.database, id))!.meal.menuItems.map(
    ({ name, nutrientsPerServing }) =>
      `${name} ${nutrientsPerServing.energyKcal ?? '-'}`,
  );
const undo = async (id: string) =>
  expect(await undoConversationChange(f.database, id)).toBe(true);

describe('an appointment', () => {
  const ask = (message: string, text: string) =>
    f.say(message, [change('예약', text, message, 'record')]);
  beforeEach(() => addAppointment(f.database, '서울내과', before.at));

  test.each([
    [
      'its time',
      '병원 예약을 오후 3시로 바꿔 줘.',
      localTime(3, 15).written,
      { effectiveAt: localTime(3, 15).at },
    ],
    [
      'its day',
      '병원 예약을 내일로 옮겨 줘.',
      localTime(1, 10).written,
      { effectiveAt: localTime(1, 10).at },
    ],
    [
      'its place',
      '병원 예약 이름을 한강내과로 고쳐 줘.',
      '한강내과',
      { clinicLabel: '한강내과' },
    ],
    [
      'its place and time',
      '예약을 내일 오전 9시 반 한강내과로 바꿔 줄래?',
      `${localTime(1, 9, 30).written} 한강내과 진료 예약`,
      { clinicLabel: '한강내과', effectiveAt: localTime(1, 9, 30).at },
    ],
    [
      'its note',
      '병원 예약에 금식이라고 메모를 바꿔 줘.',
      '메모: 금식',
      { note: '금식' },
    ],
  ])('gets %s at once and gives it back', async (_, message, text, next) => {
    const earlier = await visit();
    const { requestId, lines } = await ask(message, text);
    expect(lines).toMatchObject([
      {
        item: 'record',
        action: 'change',
        state: 'done',
        undoable: true,
        opens: { kind: 'appointment', id: 'visit-서울내과' },
      },
    ]);
    expect(await visit()).toMatchObject(next);
    expect(changed).toEqual(['appointment']);
    await undo(lines[0].id);
    expect(await visit()).toEqual(earlier);
    expect((await f.lines(requestId))[0]).toMatchObject({ state: 'undone' });
    expect(changed).toEqual(['appointment', 'appointment']);
  });

  test.each([
    ['a time', '병원 예약을 오후 3시로 바꿔 줘.', localTime(3, 16).written],
    ['a day', '병원 예약을 내일로 옮겨 줘.', localTime(2, 10).written],
    ['a place', '병원 예약 이름을 고쳐 줘.', '한강내과'],
    ['this place', '병원 예약 이름을 한강내과로 고쳐 줘.', '한강치과'],
    [
      'a week that far away',
      '병원 예약을 다음 주 화요일로 바꿔 줘.',
      localTime(((9 - new Date().getDay()) % 7) + 35, 10).written,
    ],
  ])(
    'keeps its own when the person did not say %s',
    async (_, message, text) => {
      const earlier = await visit();
      const { lines } = await ask(message, text);
      expect(lines).toMatchObject([{ action: 'change', state: 'failed' }]);
      expect(await visit()).toEqual(earlier);
    },
  );
});

describe('a meal', () => {
  const ask = (message: string, text: string) =>
    f.say(message, [change('김치찌개', text, message, 'record')]);
  let id: string;
  beforeEach(async () => {
    id = await addMeal(f.database, ['김치찌개', '밥'], localTime(-1, 12).at);
  });

  test.each([
    [
      'another dish',
      '김치찌개를 된장찌개로 고쳐 줘.',
      '된장찌개, 밥',
      ['된장찌개 300', '밥 300'],
    ],
    [
      'another dish, when the model leaves out the rest',
      '김치찌개를 된장찌개로 고쳐 줘.',
      '된장찌개',
      ['된장찌개 300', '밥 300'],
    ],
    [
      'one more dish',
      '김치찌개 먹은 점심에 계란말이도 추가해서 수정해 줘.',
      '계란말이',
      ['김치찌개 300', '밥 300', '계란말이 -'],
    ],
  ])('gets %s at once and gives it back', async (_, message, text, next) => {
    const { lines } = await ask(message, text);
    expect(lines).toMatchObject([
      { state: 'done', undoable: true, opens: { kind: 'meal', id } },
    ]);
    expect(await dishes(id)).toEqual(next);
    expect(changed).toEqual(['meal']);
    await undo(lines[0].id);
    expect(await dishes(id)).toEqual(['김치찌개 300', '밥 300']);
  });

  test('gets another time and gives it back', async () => {
    const time = async () => (await readMeal(f.database, id))!.meal.occurredAt;
    const { lines } = await ask(
      '김치찌개 먹은 시간을 오전 11시로 바꿔 줘.',
      localTime(-1, 11).written,
    );
    expect(await time()).toBe(localTime(-1, 11).at);
    await undo(lines[0].id);
    expect(await time()).toBe(localTime(-1, 12).at);
  });

  test('keeps its dishes when the person did not say the new one', async () => {
    for (const [asked, dish] of [
      ['김치찌개 고쳐 줘.', '비빔밥'],
      ['김치찌개를 된장찌개로 고쳐 줘.', '된장국'],
    ]) {
      const { lines } = await ask(asked, dish);
      expect(lines).toMatchObject([{ action: 'change', state: 'failed' }]);
    }
    expect(await dishes(id)).toEqual(['김치찌개 300', '밥 300']);
  });
});
