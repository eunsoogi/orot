import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { decodeSavedSymptomSummary } from '../../../storage/symptomSummaryStorageCodec';
import { savedHealthPattern } from '../../../storage/testSupport/savedHealthPatternFixture';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { dailyLinkSession } from '../dailyLinkSession';
import { readDailyLink } from '../dailyLinkedSource';
import { fingerprint } from '../evidenceUtils';
import { RetainedSourceInvalidError } from '../retainedSourceError';
import { prepareLinkedRows } from '../testSupport/dailyLinkedRows';

test.each([r.conversation, r.generated])(
  'a refused newest direct %s never falls through to an admitted memory-linked result',
  async kind => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      const { memory, conversations, direct, reviewed } =
        await prepareLinkedRows(database);
      const isConversation = kind === r.conversation;
      const directId = isConversation ? 'pattern' : 'direct-newest';
      const indirectId = isConversation
        ? 'memory-linked-answer'
        : 'synthetic-summary';
      if (isConversation) {
        const common = {
          sessionId: 'synthetic-session',
          providerId: 'synthetic',
          modelId: 'synthetic',
          status: 'complete' as const,
          question: 'Synthetic question',
          answer: 'Synthetic answer',
        };
        await conversations.append({
          ...common,
          id: 'pattern',
          createdAt: '2035-01-01T05:00:00.000Z',
          healthPattern: savedHealthPattern,
          sources: [direct],
          citations: [direct.reference],
        });
        await conversations.append({
          ...common,
          id: 'memory-linked-answer',
          createdAt: '2035-01-01T06:00:00.000Z',
          sources: [reviewed],
          citations: [reviewed.reference],
        });
      } else {
        // The original stock summary is over the reviewed memory. Save two
        // separate direct results using its admitted body and the real writer.
        const original = decodeSavedSymptomSummary(
          (
            await database.execute(
              "SELECT result_json FROM symptom_summary_runs WHERE id='synthetic-summary'",
            )
          ).rows[0]?.result_json,
        );
        if (!original) throw new Error('Missing exact original summary');
        for (const [id, createdAt] of [
          ['direct-older', '2035-01-01T05:00:00.000Z'],
          [directId, '2035-01-01T06:00:00.000Z'],
        ] as const)
          await createSymptomSummaryStorage(database).append({
            ...original,
            id,
            createdAt,
            analysis: {
              ...original.analysis,
              hypotheses: original.analysis.hypotheses.map(item => ({
                ...item,
                supportingEvidence: [direct.reference],
              })),
            },
            sources: [direct],
          });
      }
      const calendar = createDailyReportCalendarWindow({
        localDate: '2035-01-01',
        timeZone: 'UTC',
        requestedAt: '2035-01-01T12:00:00Z',
      });
      if (calendar.status !== 'ready') throw new Error('Missing calendar');
      const day = calendar.context;
      const snapshot = await readDailyReportSnapshot(database, day, {});
      const row = dailyReadAt(snapshot, [[0]], day, 0);
      if (!row || row.span) throw new Error('Missing exact anchor');
      const anchor = snapshot.lineage[0]!;
      expect(
        await readDailyLink(database, kind, day, anchor, () => true),
      ).toMatchObject({ id: directId });
      const linked = {
        kind: 'reviewed_memory' as const,
        localId: memory.id,
        revision: fingerprint({ text: memory.text, meta: memory.meta }),
      };
      const indirect = await readDailyLink(
        database,
        kind,
        day,
        linked,
        () => true,
      );
      expect(indirect).toMatchObject({ id: indirectId });
      if (isConversation) {
        await database.execute(
          "INSERT INTO conversation_invalid_parents VALUES ('pattern')",
        );
        await expect(
          readDailyLink(database, kind, day, anchor, () => true),
        ).rejects.toBeInstanceOf(RetainedSourceInvalidError);
      } else {
        await database.execute(
          'INSERT INTO conversation_invalid_summaries VALUES (?)',
          [directId],
        );
        expect(
          await readDailyLink(database, kind, day, anchor, () => true),
        ).toBeUndefined();
      }
      expect(
        await readDailyLink(database, kind, day, linked, () => true),
      ).toEqual(indirect);
      const rows = async () =>
        (
          await database.execute(
            isConversation
              ? 'SELECT * FROM conversation_artifacts ORDER BY id'
              : 'SELECT * FROM symptom_summary_runs ORDER BY id',
          )
        ).rows;
      const before = await rows();
      const session = dailyLinkSession(
        { database, ask: async () => true },
        day,
        snapshot,
        [[0]],
        new Map([[0, row]]),
      );
      const call = (
        name: string,
        args: { query: string } | { evidenceId: string },
      ) =>
        session.lookup(
          name,
          args,
          new AbortController().signal,
          () => true,
          async () => true,
        );
      expect(await call(r.memory, { query: 'linked' })).toEqual({
        items: [{ index: 0, linkedAt: '2035-01-01T04:00:00.000Z', via: 'o' }],
      });
      const empty = {
        items: [],
        reason: 'no_matching_records_in_daily_report_window',
      };
      expect(await call(kind, { query: 'linked' })).toEqual(empty);
      expect(await call(r.personalSource, { evidenceId: 'e1' })).toEqual(empty);
      expect(await call(r.memorySource, { evidenceId: 'e1' })).toEqual(empty);
      expect(await session.recheck()).toBe(true);
      expect(await rows()).toEqual(before);
      session.close();
    } finally {
      close();
    }
  },
);
