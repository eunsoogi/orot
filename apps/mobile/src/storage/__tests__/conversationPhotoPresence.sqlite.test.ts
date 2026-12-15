import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { conversationPhotoExclusion } from '../../healthEvidence/analysisExclusions';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { readConversationPhotoPresence } from '../conversationStoredPhotoLinks';

const period = {
  fromInclusive: '2026-12-06T15:00:00.000Z',
  toExclusive: '2026-12-08T15:00:00.000Z',
  timeZone: 'Asia/Seoul',
};
const nextDay = '2026-12-07T15:00:00.000Z';
const daily = { kind: 'daily_report', mode: 'new' } as const;
const id = (digit: string) => 'photo-reply:' + digit.repeat(32);
const reply = {
  createdAt: period.toExclusive,
  submittedAt: period.fromInclusive,
  authoredCaption: 'synthetic private caption',
  text: 'synthetic private answer',
};

test('the app counts only live in-period attachments without selecting any part of a turn', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const store = createConversationArtifactStorage(database);
    await store.createSession('owned', await store.currentGeneration());
    const read = () => readConversationPhotoPresence(database, period);
    expect(
      await conversationPhotoExclusion(daily, read, ['missing']),
    ).toBeUndefined();
    for (const [digit, submittedAt] of [
      ['1', period.fromInclusive],
      ['2', period.toExclusive],
      ['3', '2026-12-06T14:59:59.999Z'],
      ['4', nextDay],
      ['5', nextDay],
    ] as const) {
      await store.writeDirectPhotoReply(
        'owned',
        0,
        { ...reply, id: id(digit), submittedAt, photoCount: 3 },
        () => true,
      );
    }
    await database.execute(
      'INSERT INTO conversation_deleted_artifacts VALUES (?)',
      [id('4')],
    );
    await database.execute(
      'INSERT INTO conversation_invalid_parents VALUES (?)',
      [id('5')],
    );
    // Even undecodable old input is irrelevant. Only the ownership link counts.
    const source = (i: number) =>
      '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
    for (const [index, status] of [
      'completed',
      'interrupted',
      'cancelled',
      'active',
      'completed',
      'completed',
      'completed',
      'completed',
      'completed',
      'completed',
    ].entries()) {
      await database.execute(
        `INSERT INTO conversation_requests
           (id, session_id, session_version, question, created_at, status, input_json)
         VALUES (?, 'owned', ?, 'synthetic question', ?, ?, 'not OCR JSON')`,
        [
          String(index),
          index === 5 ? 1 : 0,
          index === 6 ? period.toExclusive : nextDay,
          status,
        ],
      );
      if (index !== 7)
        await database.execute(
          'INSERT INTO conversation_request_sources VALUES (?, ?)',
          [String(index), index === 8 ? 'unrelated' : source(index)],
        );
    }
    await database.execute(
      'INSERT INTO conversation_request_removed_sources VALUES (?)',
      [source(3)],
    );
    await database.execute(
      'INSERT INTO conversation_session_photo_cleanup VALUES (?, 1)',
      [source(4)],
    );
    await database.execute(
      'INSERT INTO conversation_invalid_parents VALUES (?)',
      ['9'],
    );
    const statement = jest.spyOn(database, 'execute');
    const result = await read();
    expect(statement).toHaveBeenCalledTimes(1);
    expect(statement.mock.calls[0]![0]).not.toMatch(
      /select\s+(?:\w+\.)?\*|input_json|question|reply_text|authored_caption|result_json|source_records/i,
    );
    expect(result).toEqual({
      count: 5,
      unit: 'photos',
      attachmentDates: ['2026-12-07', '2026-12-08'],
    });
    const metadata = jest.fn(read);
    const eligible = [
      'daily_report',
      'visit_questions',
      'possibilities',
    ] as const;
    const excluded = ['health_summary', 'health_pattern_finder'] as const;
    for (const kind of [...eligible, ...excluded]) {
      expect(
        await conversationPhotoExclusion({ kind, mode: 'saved' }, metadata, [
          'missing',
        ]),
      ).toBeUndefined();
    }
    for (const kind of excluded) {
      expect(
        await conversationPhotoExclusion({ kind, mode: 'new' }, metadata, [
          'missing',
        ]),
      ).toBeUndefined();
    }
    expect(metadata).not.toHaveBeenCalled();
    for (const kind of eligible) {
      expect(
        await conversationPhotoExclusion({ kind, mode: 'new' }, metadata, [
          'missing',
        ]),
      ).toBe(
        '사진 5장(첨부 날짜 2026-12-07, 2026-12-08)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음',
      );
      expect(metadata).toHaveBeenCalledTimes(1);
      metadata.mockClear();
    }
    // The direct send is just before this interval and both legacy receipts
    // are at its exclusive end. The answer date must not move an attachment.
    expect(
      await conversationPhotoExclusion(
        daily,
        () =>
          store.conversationPhotoPresence({
            ...period,
            fromInclusive: '2026-12-06T15:00:00.001Z',
            toExclusive: nextDay,
          }),
        ['missing'],
      ),
    ).toBeUndefined();
    await database.execute(
      'UPDATE conversation_artifact_sessions SET generation = generation + 1',
    );
    expect(
      await conversationPhotoExclusion(daily, read, ['missing']),
    ).toBeUndefined();
    await database.execute(
      'UPDATE conversation_artifact_sessions SET generation = generation - 1',
    );
    expect(await read()).toEqual(result);
    await database.execute(
      'INSERT INTO conversation_deleted_artifacts VALUES (?)',
      [id('1')],
    );
    await database.execute(
      'INSERT INTO conversation_request_removed_sources VALUES (?), (?)',
      [source(0), source(1)],
    );
    expect(
      await conversationPhotoExclusion(daily, read, ['missing']),
    ).toBeUndefined();
  } finally {
    close();
  }
});

test('never estimates a legacy group size or treats a reply time as an attachment date', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const store = createConversationArtifactStorage(database);
    await store.createSession('owned', await store.currentGeneration());
    const line = () =>
      conversationPhotoExclusion(
        daily,
        () => store.conversationPhotoPresence(period),
        ['missing'],
      );
    await store.writeDirectPhotoReply(
      'owned',
      0,
      {
        id: id('1'),
        createdAt: nextDay,
        text: reply.text,
      },
      () => true,
    );
    expect(await line()).toBeUndefined();
    await store.writeDirectPhotoReply(
      'owned',
      0,
      { ...reply, id: id('2') },
      () => true,
    );
    await store.writeDirectPhotoReply(
      'owned',
      0,
      {
        ...reply,
        id: id('3'),
        photoCount: 3,
      },
      () => true,
    );
    const notice =
      '사진 첨부 2건(첨부 날짜 2026-12-07)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음';
    expect(await line()).toBe(notice);
    await expect(
      store.writeDirectPhotoReply(
        'owned',
        0,
        {
          ...reply,
          id: id('4'),
          photoCount: 4,
        },
        () => true,
      ),
    ).rejects.toThrow();
    await store.hideSession('owned', 0);
    expect(await line()).toBeUndefined();
    await store.undoHiddenSession('owned', 1);
    expect(await line()).toBe(notice);
    await store.hideSession('owned', 2);
    await store.finalizeHiddenSession('owned', 3);
    expect(await line()).toBeUndefined();
  } finally {
    close();
  }
});
