import { AppointmentSchema } from '@orot/domain';
import { earlierConversationNote } from '../testSupport/earlierConversationNote';
import { addAppointment, localTime } from '../testSupport/conversationRecords';
import {
  change,
  conversationChangeFixture,
  forget,
  save,
} from '../testSupport/conversationChangeFixture';

let f: Awaited<ReturnType<typeof conversationChangeFixture>>;
beforeEach(async () => {
  f = await conversationChangeFixture();
});
afterEach(() => f.close());

const diabetes = '당뇨가 있어요.';
const asthma = '천식이 있어요.';

test.each([
  '천식 말고, 당뇨 기억 지워 줘.',
  '천식은 빼고 당뇨 기억 지워 줘.',
  '천식은 그대로 두고, 당뇨 기억 지워 줘.',
  '천식은 남겨 두고 당뇨 기억 지워 줘.',
])(
  'an excluded name stays stored in either proposal order: %s',
  async request => {
    for (const reverse of [false, true]) {
      for (const text of [diabetes, asthma])
        await f.say(text, [save(text, text)]);
      const offers = [forget(diabetes), forget(asthma)];
      const { lines } = await f.say(
        request,
        reverse ? offers.reverse() : offers,
      );
      expect(lines.filter(line => line.state === 'done')).toHaveLength(1);
      expect(await f.memories()).toEqual([asthma]);
    }
  },
);

test.each(['당뇨약을 먹어요.', '당뇨 약을 먹어요.'])(
  'a spaced medication name selects only the medication (%s)',
  async medication => {
    for (const text of [diabetes, medication])
      await f.say(text, [save(text, text)]);
    const question = '당뇨 약 기억 지워 줘.';
    const wrong = await f.say(question, [forget(diabetes)]);
    expect(wrong.lines).toMatchObject([{ state: 'failed' }]);
    const shortWrong = await f.say(question, [forget('당뇨')]);
    expect(shortWrong.lines).toMatchObject([{ state: 'failed' }]);
    expect(await f.memories()).toEqual([diabetes, medication].sort());
    const spacedRight = await f.say(question, [forget('당뇨 약')]);
    expect(spacedRight.lines).toMatchObject([{ state: 'done' }]);
    expect(await f.memories()).toEqual([diabetes]);
    await f.say(medication, [save(medication, medication)]);
    const right = await f.say(question, [forget(medication)]);
    expect(right.lines).toMatchObject([{ state: 'done' }]);
    expect(await f.memories()).toEqual([diabetes]);
  },
);

test.each([false, true])(
  'each sentence authorizes its own name and kind (reversed: %s)',
  async reverse => {
    await f.say(diabetes, [save(diabetes, diabetes)]);
    await earlierConversationNote(f.database, {
      kind: 'record',
      sessionId: 'earlier',
      requestId: 'record',
      text: asthma,
    });
    const offers = [forget(diabetes), forget(asthma, 'record')];
    if (reverse) offers.reverse();
    const swapped = await f.say(
      '당뇨 기록 지워 줘. 천식 기억 지워 줘.',
      offers,
    );
    expect(swapped.lines.map(line => line.state)).toEqual(['failed', 'failed']);
    expect((await f.history.list()).map(entry => entry.details).sort()).toEqual(
      [diabetes, asthma].sort(),
    );
    const aligned = await f.say(
      '당뇨 기억 지워 줘. 천식 기록 지워 줘.',
      offers,
    );
    expect(aligned.lines.map(line => line.state)).toEqual(['done', 'done']);
    expect(await f.history.list()).toHaveLength(0);
  },
);

test('an appointment name cannot borrow a time from another cancellation', async () => {
  const seoul = await addAppointment(
    f.database,
    '서울내과',
    localTime(3, 10).at,
  );
  const busan = await addAppointment(
    f.database,
    '부산내과',
    localTime(3, 10).at,
  );
  const offers = [forget('서울내과', 'record'), forget('부산내과', 'record')];
  const { lines } = await f.say(
    '서울내과 오후 3시 예약 취소해 줘. 부산내과 오전 10시 예약 취소해 줘.',
    offers,
  );
  expect(lines.map(line => line.state)).toEqual(['failed', 'done']);
  const { rows } = await f.database.execute(
    'SELECT id, payload_json FROM appointments WHERE id IN (?, ?)',
    [seoul, busan],
  );
  expect(
    Object.fromEntries(
      rows.map(row => [
        row.id,
        AppointmentSchema.parse(JSON.parse(String(row.payload_json))).status,
      ]),
    ),
  ).toEqual({ [seoul]: 'scheduled', [busan]: 'cancelled' });
});

test.each([
  '서울내과 오후 3시 예약 취소해 줘. 부산내과 오전 10시 예약 취소해 줘.',
  '부산내과 오전 10시 예약 취소해 줘. 서울내과 오후 3시 예약 취소해 줘.',
  '부산내과 오전 10시 예약 취소해 줘.',
])('single seoul appointment stays scheduled for %s', async question => {
  const seoul = await addAppointment(
    f.database,
    '서울내과',
    localTime(3, 10).at,
  );
  const { lines } = await f.say(question, [forget('서울내과', 'record')]);
  expect(lines).toMatchObject([{ state: 'failed' }]);
  const row = (
    await f.database.execute(
      'SELECT payload_json FROM appointments WHERE id = ?',
      [seoul],
    )
  ).rows[0]?.payload_json;
  expect(AppointmentSchema.parse(JSON.parse(String(row))).status).toBe(
    'scheduled',
  );
});

test('an explicit record deletion cannot delete an identically worded memory', async () => {
  const fact = '당뇨가 있어요.';
  await f.say(fact, [save(fact, fact)]);
  await earlierConversationNote(f.database, {
    kind: 'record',
    sessionId: 'elsewhere',
    requestId: 'record',
    text: fact,
  });
  const { lines } = await f.say('당뇨 기록 지워 줘.', [
    forget(fact),
    forget(fact, 'record'),
  ]);
  expect(lines.filter(line => line.state === 'done')).toMatchObject([
    { item: 'record', action: 'forget' },
  ]);
  expect(await f.memories()).toEqual([fact]);
  expect(await f.history.list()).toHaveLength(1);
});

test.each([
  '서울내과 오후 3시 예약 취소해 줘.',
  '내일 서울내과 예약 취소해 줘.',
])('%s does not cancel another appointment', async question => {
  const id = await addAppointment(f.database, '서울내과', localTime(3, 10).at);
  const entry = async () =>
    AppointmentSchema.parse(
      JSON.parse(
        String(
          (
            await f.database.execute(
              'SELECT payload_json FROM appointments WHERE id = ?',
              [id],
            )
          ).rows[0]?.payload_json,
        ),
      ),
    );
  const { lines } = await f.say(question, [forget('서울내과', 'record')]);
  expect(lines).toMatchObject([{ state: 'failed' }]);
  expect(await entry()).toMatchObject({ status: 'scheduled' });
  await f.say('서울내과 오전 10시 예약 취소해 줘.', [
    forget('서울내과', 'record'),
  ]);
  expect(await entry()).toMatchObject({ status: 'cancelled' });
});

test('this year does not select last year’s surgery', async () => {
  const fact = '저는 작년에 무릎 수술을 했어요.';
  await f.say(fact, [save(fact, fact)]);
  await f.say('올해 무릎 수술 기억 지워 줘.', [forget('무릎 수술')]);
  expect(await f.memories()).toEqual([fact]);
});

test.each([false, true])(
  'an explicit correction stays a correction (reversed: %s)',
  async reverse => {
    const diagnosis = '당뇨가 있어요.';
    const treatment = '당뇨약을 먹어요.';
    const replacement = '천식이 있어요.';
    for (const fact of [diagnosis, treatment, replacement])
      await earlierConversationNote(f.database, {
        sessionId: 'elsewhere',
        requestId: fact,
        text: fact,
        kind: 'record',
      });
    const question = '당뇨 기록을 천식이 있어요로 고쳐 줘.';
    const proposals = [
      change(diagnosis, replacement, question, 'record'),
      change(treatment, replacement, question, 'record'),
    ];
    const result = await f.say(
      question,
      reverse ? proposals.reverse() : proposals,
    );
    expect(result.lines.filter(line => line.state === 'done')).toMatchObject([
      { action: 'change' },
    ]);
    expect((await f.history.list()).map(entry => entry.details).sort()).toEqual(
      [treatment, replacement, replacement].sort(),
    );
  },
);
