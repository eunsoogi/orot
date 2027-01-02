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
