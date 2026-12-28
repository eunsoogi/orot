import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { decodeAgentMemoryRecord } from '../../../storage/agentMemoryStorageRecords';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { readDailyLink } from '../dailyLinkedSource';
import { dailyLinkSession } from '../dailyLinkSession';
import {
  prepareLinkedRows,
  seedDailyLinkedRows,
} from '../testSupport/dailyLinkedRows';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';

test.each([false, true])(
  'a selected undecodable memory leaves the other link intact, reverse=%s',
  async reverse => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      const first = await prepareLinkedRows(database);
      const other = {
        ...reportObservation,
        id: 'synthetic-other-memory-source',
        effectiveAt: '2035-01-01T02:00:00Z',
        recordedAt: '2035-01-01T02:00:00Z',
        ingestedAt: '2035-01-01T02:00:00Z',
      };
      await createRecordRepository(database).put('health_observation', other);
      const second = await seedDailyLinkedRows(database, other, 2);
      const calendar = createDailyReportCalendarWindow({
        localDate: '2035-01-01',
        timeZone: 'UTC',
        requestedAt: '2035-01-01T12:00:00Z',
      });
      if (calendar.status !== 'ready') throw new Error('Missing calendar');
      const day = calendar.context;
      const snapshot = await readDailyReportSnapshot(database, day, {});
      const positions = [reportObservation.id, other.id].map(id =>
        snapshot.lineage.findIndex(item => item.localId === id),
      );
      expect(positions).not.toContain(-1);
      const read = (position: number) =>
        readDailyLink(
          database,
          r.memory,
          day,
          snapshot.lineage[position]!,
          () => true,
        );
      expect(await read(positions[0]!)).toMatchObject({ id: first.memory.id });
      const healthy = await read(positions[1]!);
      expect(healthy).toMatchObject({ id: second.memory.id });
      // Valid JSON still selects this exact newest row; only its body decoder
      // fails. No missing schema, cancelled run, failed SQL or invalid JSON.
      await database.execute(
        "UPDATE agent_memory_records SET record_json=json_remove(record_json,'$.text') WHERE id=?",
        [first.memory.id],
      );
      const selected = (
        await database.execute(
          "SELECT id,record_json,json_valid(record_json) AS valid,json_extract(record_json,'$.createdAt') AS instant,json_extract(record_json,'$.meta.provenance.sourceReferences[0].kind') AS kind,json_extract(record_json,'$.meta.provenance.sourceReferences[0].id') AS source FROM agent_memory_records WHERE id=?",
          [first.memory.id],
        )
      ).rows[0];
      expect(selected).toMatchObject({
        id: first.memory.id,
        valid: 1,
        instant: first.memory.createdAt,
        kind: 'health_observation',
        source: reportObservation.id,
      });
      expect(() => decodeAgentMemoryRecord(selected?.record_json)).toThrow(
        'Encrypted agent-memory data is invalid.',
      );
      expect(
        (
          await database.execute(
            'SELECT source_id FROM agent_memory_removed_sources WHERE source_id=?',
            [reportObservation.id],
          )
        ).rows,
      ).toEqual([]);
      expect(await read(positions[1]!)).toEqual(healthy);
      const rows = async () =>
        (
          await database.execute(
            'SELECT * FROM agent_memory_records ORDER BY id',
          )
        ).rows;
      const before = await rows();
      if (reverse) positions.reverse();
      const groups = positions.map(position => [position]);
      const reads = new Map(
        groups.map((_, index) => {
          const row = dailyReadAt(snapshot, groups, day, index);
          if (!row || row.span) throw new Error('Missing exact anchor');
          return [index, row] as const;
        }),
      );
      const session = dailyLinkSession(
        { database, ask: async () => true },
        day,
        snapshot,
        groups,
        reads,
      );
      expect(
        await session.lookup(
          r.memory,
          { query: 'linked' },
          new AbortController().signal,
          () => true,
          async () => true,
        ),
      ).toEqual({
        items: [
          {
            index: reverse ? 0 : 1,
            linkedAt: '2035-01-01T04:00:00.000Z',
            via: 'o',
          },
        ],
      });
      expect(await session.recheck()).toBe(true);
      expect(await rows()).toEqual(before);
      session.close();
    } finally {
      close();
    }
  },
);
