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

const seedKindPair = async (tag: string) => {
  await f.say(diabetes, [save(diabetes, diabetes)]);
  await earlierConversationNote(f.database, {
    kind: 'record',
    sessionId: 'earlier',
    requestId: `record-${tag}`,
    text: asthma,
  });
};
const visitStatuses = async (...ids: string[]) => {
  const { rows } = await f.database.execute(
    `SELECT id, payload_json FROM appointments WHERE id IN (${ids.map(() => '?').join(', ')})`,
    ids,
  );
  return Object.fromEntries(
    rows.map(row => [
      row.id,
      AppointmentSchema.parse(JSON.parse(String(row.payload_json))).status,
    ]),
  );
};

test.each([
  [
    'comma',
    '당뇨 기록 지워 줘, 천식 기억 지워 줘.',
    '당뇨 기억 지워 줘, 천식 기록 지워 줘.',
  ],
  [
    'and',
    '당뇨 기록 지워 주고 천식 기억 지워 줘.',
    '당뇨 기억 지워 주고 천식 기록 지워 줘.',
  ],
  [
    'and-comma',
    '당뇨 기록 지워 주고, 천식 기억 지워 줘.',
    '당뇨 기억 지워 주고, 천식 기록 지워 줘.',
  ],
])(
  'isolates memory vs record kind per %s clause',
  async (_label, crossed, matched) => {
    for (const reverse of [false, true]) {
      await seedKindPair(reverse ? 'r' : 'f');
      const offers = [forget(diabetes), forget(asthma, 'record')];
      if (reverse) offers.reverse();
      const wrong = await f.say(crossed, offers);
      expect(wrong.lines.map(line => line.state)).toEqual(['failed', 'failed']);
      expect(
        (await f.history.list()).map(entry => entry.details).sort(),
      ).toEqual([diabetes, asthma].sort());
      const right = await f.say(matched, offers);
      expect(right.lines.map(line => line.state)).toEqual(['done', 'done']);
      expect(await f.history.list()).toHaveLength(0);
    }
  },
);

test.each([
  [
    'comma',
    '서울내과 오후 3시 예약 취소해 줘, 부산내과 오전 10시 예약 취소해 줘.',
    '서울내과 오전 10시 예약 취소해 줘, 부산내과 오후 3시 예약 취소해 줘.',
  ],
  [
    'and',
    '서울내과 오후 3시 예약 취소해 주고 부산내과 오전 10시 예약 취소해 줘.',
    '서울내과 오전 10시 예약 취소해 주고 부산내과 오후 3시 예약 취소해 줘.',
  ],
  [
    'and-comma',
    '서울내과 오후 3시 예약 취소해 주고, 부산내과 오전 10시 예약 취소해 줘.',
    '서울내과 오전 10시 예약 취소해 주고, 부산내과 오후 3시 예약 취소해 줘.',
  ],
])(
  'isolates appointment times per %s clause',
  async (_label, crossed, matched) => {
    const seoul = await addAppointment(
      f.database,
      '서울내과',
      localTime(3, 10).at,
    );
    const busan = await addAppointment(
      f.database,
      '부산내과',
      localTime(3, 15).at,
    );
    const offers = [forget('서울내과', 'record'), forget('부산내과', 'record')];
    const wrong = await f.say(crossed, offers);
    expect(wrong.lines.map(line => line.state)).toEqual(['failed', 'failed']);
    expect(await visitStatuses(seoul, busan)).toEqual({
      [seoul]: 'scheduled',
      [busan]: 'scheduled',
    });
    const right = await f.say(matched, offers);
    expect(right.lines.map(line => line.state)).toEqual(['done', 'done']);
    expect(await visitStatuses(seoul, busan)).toEqual({
      [seoul]: 'cancelled',
      [busan]: 'cancelled',
    });
  },
);

test.each([
  ['천식 말고, 당뇨 기억 지워 줘.', asthma],
  ['천식 빼고, 당뇨 기억 지워 줘.', asthma],
  ['천식은 제외하고, 당뇨 기억 지워 줘.', asthma],
  ['천식은 그대로 두고, 당뇨 기억 지워 줘.', asthma],
  ['천식은 남겨 두고, 당뇨 기억 지워 줘.', asthma],
  ['천식은 놔두고, 당뇨 기억 지워 줘.', asthma],
  ['천식 기억은 지우지 말고, 당뇨 기억 지워 줘.', asthma],
  ['천식 기억은 지우지 마, 당뇨 기억 지워 줘.', asthma],
  ['당뇨 기억 지워 줘, 천식 기억은 지우지 마.', asthma],
])('keeps excluded item in %s', async (request, kept) => {
  await f.say(diabetes, [save(diabetes, diabetes)]);
  await f.say(kept, [save(kept, kept)]);
  const { lines } = await f.say(request, [forget(kept), forget(diabetes)]);
  expect(lines.filter(line => line.state === 'done')).toHaveLength(1);
  expect(await f.memories()).toEqual([kept]);
});

test.each([
  ['당뇨 약은 그대로 두고, 당뇨 기억만 지워 줘.', '당뇨 약을 먹어요.'],
  ['당뇨 기억은 그대로 두고, 당뇨 약 기억을 지워 줘.', diabetes],
])('keeps exact medication/disease exclusion in %s', async (request, kept) => {
  const med = '당뇨 약을 먹어요.';
  await f.say(diabetes, [save(diabetes, diabetes)]);
  await f.say(med, [save(med, med)]);
  const { lines } = await f.say(request, [forget(diabetes), forget(med)]);
  expect(lines.filter(line => line.state === 'done')).toHaveLength(1);
  expect(await f.memories()).toEqual([kept]);
});

test.each([
  ['10:00', 22, 0, 'scheduled'],
  ['00:00', 0, 0, 'cancelled'],
  ['00:00', 12, 0, 'scheduled'],
  ['12:00', 12, 0, 'cancelled'],
  ['12:00', 0, 0, 'scheduled'],
  ['03:30', 15, 30, 'scheduled'],
  ['12:15', 0, 15, 'scheduled'],
] as const)('single visit %s at %d:%d -> %s', async (said, h, m, expected) => {
  const id = await addAppointment(
    f.database,
    '서울내과',
    localTime(3, h, m).at,
  );
  await f.say(`서울내과 ${said} 예약 취소해 줘.`, [
    forget('서울내과', 'record'),
  ]);
  expect((await visitStatuses(id))[id]).toBe(expected);
});

test('keeps shared-verb lists, mixed actions, remainder delete, and non-request -고', async () => {
  await f.say(diabetes, [save(diabetes, diabetes)]);
  await f.say(asthma, [save(asthma, asthma)]);
  const nonReq = await f.say('생활 습관을 바꾸고 싶어요.', [
    change(diabetes, asthma, '생활 습관을 바꾸고 싶어요.'),
  ]);
  expect(nonReq.lines.every(line => line.action !== 'change')).toBe(true);
  expect(await f.memories()).toEqual(
    expect.arrayContaining([diabetes, asthma]),
  );
  const shared = await f.say('당뇨, 천식 기억 지워 줘.', [
    forget(diabetes),
    forget(asthma),
  ]);
  expect(shared.lines.filter(line => line.state === 'done')).toHaveLength(2);
  expect(await f.memories()).not.toContain(diabetes);
  expect(await f.memories()).not.toContain(asthma);

  await f.say(diabetes, [save(diabetes, diabetes)]);
  const seoul = await addAppointment(
    f.database,
    '서울내과',
    localTime(3, 10).at,
  );
  const mixed = await f.say(
    '당뇨 기억 지워 주고, 서울내과 예약 오후 4시로 바꿔 줘.',
    [
      forget(diabetes),
      change(
        '서울내과',
        '오후 4시',
        '서울내과 예약 오후 4시로 바꿔 줘.',
        'record',
      ),
    ],
  );
  expect(mixed.lines.filter(line => line.state === 'done')).toHaveLength(2);
  expect(await f.memories()).not.toContain(diabetes);
  expect((await visitStatuses(seoul))[seoul]).toBe('scheduled');

  await f.say(diabetes, [save(diabetes, diabetes)]);
  await f.say(asthma, [save(asthma, asthma)]);
  const remainder = await f.say('나머지 기억 전부 지워 줘.', [
    forget(diabetes),
    forget(asthma),
  ]);
  expect(remainder.lines.filter(line => line.state === 'done')).toHaveLength(2);
  expect(await f.memories()).not.toContain(diabetes);
  expect(await f.memories()).not.toContain(asthma);

  const s2 = await addAppointment(f.database, '서울내과', localTime(3, 10).at);
  const b2 = await addAppointment(f.database, '부산내과', localTime(3, 15).at);
  await f.say(
    '서울내과 오전 10시 예약은 취소하지 말고, 부산내과 오후 3시 예약 취소해 줘.',
    [forget('서울내과', 'record'), forget('부산내과', 'record')],
  );
  expect(await visitStatuses(s2, b2)).toEqual({
    [s2]: 'scheduled',
    [b2]: 'cancelled',
  });
});
