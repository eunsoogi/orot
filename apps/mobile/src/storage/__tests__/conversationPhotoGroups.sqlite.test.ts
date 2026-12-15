import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { conversationPhotoExclusion } from '../../healthEvidence/analysisExclusions';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

const period = {
  fromInclusive: '2026-03-01T00:00:00.000Z',
  toExclusive: '2026-03-05T00:00:00.000Z',
  timeZone: 'UTC',
};
const sent = '2026-03-03T01:00:00.000Z';
const later = '2026-03-04T01:00:00.000Z';
// SQLite can normalize this to a day inside the window. It is not a real date.
const impossible = '2026-02-30T00:00:00.000Z';
const before = '2026-02-28T23:59:59.999Z';
const daily = { kind: 'daily_report', mode: 'new' } as const;

test('direct groups keep their identities and only eligible groups control the unit', async () => {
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
    const first = 'photo-reply:' + 'a'.repeat(32);
    const second = 'photo-reply:' + 'b'.repeat(32);
    for (const [id, photoCount] of [
      [first, 2],
      [second, 3],
    ] as const) {
      await store.writeDirectPhotoReply(
        'owned',
        0,
        {
          id,
          photoCount,
          submittedAt: sent,
          createdAt: later,
          text: 'synthetic',
        },
        () => true,
      );
    }
    expect(await line()).toBe(
      '사진 5장(첨부 날짜 2026-03-03)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음',
    );
    // Two different submissions may share both their time and group size.
    await database.execute(
      'UPDATE conversation_direct_photo_replies SET photo_count=2 WHERE id=?',
      [second],
    );
    expect(await line()).toContain('사진 4장');
    await database.execute(
      'UPDATE conversation_direct_photo_replies SET photo_count=NULL WHERE id=?',
      [second],
    );
    expect(await line()).toBe(
      '사진 첨부 2건(첨부 날짜 2026-03-03)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음',
    );

    // Simulate older rows the current writer would not accept. Even a valid
    // answer time cannot rescue a missing or malformed submission time.
    for (const time of [
      null,
      before,
      period.toExclusive,
      impossible,
      'invalid',
    ]) {
      await database.execute(
        'UPDATE conversation_direct_photo_replies SET submitted_at=? WHERE id=?',
        [time, second],
      );
      expect(await line()).toBe(
        '사진 2장(첨부 날짜 2026-03-03)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음',
      );
    }
    await database.execute(
      'INSERT INTO conversation_deleted_artifacts VALUES (?)',
      [first],
    );
    expect(await line()).toBeUndefined();
  } finally {
    close();
  }
});

test('legacy receipts are filtered before the first valid time is chosen for each source', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const store = createConversationArtifactStorage(database);
    const generation = await store.currentGeneration();
    await store.createSession('owned', generation);
    await store.createSession('hidden', generation);
    await store.hideSession('hidden', 0);
    const primary = '12345678-1234-4234-8234-123456789abc';
    const other = '12345678-1234-4234-8234-123456789def';
    const invalidOnly = '12345678-1234-4234-8234-123456789fff';
    // Repeated ownership can span sessions and days. A different source with
    // the exact same request time is still a separate photo.
    for (const [request, source, time, session, version] of [
      ['out', primary, before, 'owned', 0],
      ['hidden-owner', primary, period.fromInclusive, 'hidden', 1],
      ['old-version', primary, period.fromInclusive, 'owned', 1],
      ['deleted', primary, period.fromInclusive, 'owned', 0],
      ['bad-clock', primary, impossible, 'owned', 0],
      ['invalid-only', invalidOnly, impossible, 'owned', 0],
      ['last', primary, later, 'owned', 0],
      ['first', primary, sent, 'owned', 0],
      ['retry', primary, sent, 'owned', 0],
      ['distinct', other, sent, 'owned', 0],
    ] as const) {
      await database.execute(
        `INSERT INTO conversation_requests
           (id, session_id, session_version, question, created_at, status)
         VALUES (?, ?, ?, '', ?, 'completed')`,
        [request, session, version, time],
      );
      await database.execute(
        'INSERT INTO conversation_request_sources VALUES (?, ?)',
        [request, source],
      );
    }
    await database.execute(
      "INSERT INTO conversation_deleted_artifacts VALUES ('deleted')",
    );
    const read = () => store.conversationPhotoPresence(period);
    expect(await read()).toStrictEqual({
      count: 2,
      unit: 'photos',
      attachmentDates: ['2026-03-03'],
    });
    await store.writeDirectPhotoReply(
      'owned',
      0,
      {
        id: 'photo-reply:' + 'c'.repeat(32),
        submittedAt: sent,
        createdAt: later,
        text: 'synthetic',
      },
      () => true,
    );
    expect(await conversationPhotoExclusion(daily, read, ['missing'])).toBe(
      '사진 첨부 3건(첨부 날짜 2026-03-03)을 반영하지 못했어요. 전송한 사진 파일을 찾을 수 없음',
    );
    await database.execute(
      'INSERT INTO conversation_request_removed_sources VALUES (?)',
      [primary],
    );
    expect(await read()).toStrictEqual({
      count: 2,
      unit: 'attachments',
      attachmentDates: ['2026-03-03'],
    });
  } finally {
    close();
  }
});
