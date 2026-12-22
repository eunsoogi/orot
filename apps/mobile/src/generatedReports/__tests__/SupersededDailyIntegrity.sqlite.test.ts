import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { invalidateDailyReportRun } from '../../storage/dailyReportInvalidation';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { attestDailyReportHistoricalDisplay } from '../../storage/dailyReportHistoricalDisplayProof';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { dailyReportRecoveryFixture } from '../../storage/testSupport/dailyReportRecoveryFixture';
import { createGeneratedReportReader } from '../readers';
import { tapCatalogRow } from '../retainedReportTap';
import { attemptRejectedDailyArchiveRenewal } from '../testSupport/dailyArchiveTapProtection';
import type { GeneratedReportRow } from '../types';

const cases = [
  'missing predecessor receipt',
  'missing successor receipt',
  'prior invalidation',
  'later explicit invalidation',
  'successor explicit invalidation',
  'predecessor body replacement',
  'successor body replacement',
  'source deletion',
  'retired owner',
  'different database',
  'normal later supersession',
  'generic active freshness',
  'native lock during renewal',
  'native generation change',
] as const;

/** Real SQLite receipt lifetime; no test-admitted model/record source is opened
 * when showing saved text. The mounted counterpart uses normal service commits. */
test.each(cases)(
  'closed Daily history preserves its exact display boundary: %s',
  scenario =>
    withMigratedDatabase(async ({ database }) => {
      const { candidate } = await dailyReportRecoveryFixture(database);
      const store = createDailyReportStorage(database);
      const successor = {
        ...candidate,
        runId: 'synthetic-archive-successor',
        mode: { kind: 'revise' as const, expectedRunId: candidate.runId },
        result: {
          ...candidate.result,
          report: {
            ...candidate.result.report,
            observations: candidate.result.report.observations.map(item => ({
              ...item,
              text: 'Different synthetic successor text',
            })),
          },
        },
      };
      const proof = (body: typeof candidate | typeof successor) =>
        attestDailyReportHistoricalDisplay({
          runId: body.runId,
          context: body.context,
          report: body.result.report,
        });
      expect(
        await store.save({
          ...candidate,
          ...(scenario !== 'missing predecessor receipt' && {
            historicalDisplayProof: proof(candidate),
          }),
        }),
      ).toEqual({ status: 'saved' });
      if (scenario === 'prior invalidation')
        await store.invalidate(candidate.runId);
      expect(
        await store.save({
          ...successor,
          ...(scenario !== 'missing successor receipt' && {
            historicalDisplayProof: proof(successor),
          }),
        }),
      ).toEqual({ status: 'saved' });
      await expect(
        store.lookup(candidate.context.identity),
      ).resolves.toMatchObject({
        status: 'saved',
        runId: successor.runId,
      });
      const unopened = jest.fn(async () => {
        throw Error('Saved body must not open a source session.');
      });
      let owner = true;
      const dependencies = { data: unopened, records: unopened };
      const reader = createGeneratedReportReader(
        database,
        dependencies,
        value => owner && value === database,
      );
      const find = async () =>
        (await reader.list()).find(row => row.id === candidate.runId);
      const row = await find();
      if (!row) throw Error('Expected exact archived listing');
      const signal = new AbortController().signal;
      // An explicit invalidation before the replacement is never undone by it.
      if (scenario === 'prior invalidation') {
        expect(row.unavailable).toBe(true);
        expect(
          await reader.read(row, signal, undefined, undefined, true),
        ).toBeNull();
        return;
      }
      expect(row.unavailable).toBe(false);
      const opened = jest.fn<void, [GeneratedReportRow]>();
      await tapCatalogRow(
        row,
        async () => reader,
        () => owner,
        opened,
        () => {},
        () => true,
      );
      const target = opened.mock.calls[0]?.[0];
      if (!target) throw Error('Expected actual owner tap');
      const read = (r = reader) =>
        r.read(target, signal, undefined, undefined, true);
      const original = await read();
      const displayed = original?.dailyReport?.sections
        .map(s => s.content)
        .join('\n');
      expect(displayed).toContain(
        candidate.result.report.observations[0]!.text,
      );
      expect(displayed).not.toContain(
        successor.result.report.observations[0]!.text,
      );

      if (scenario === 'normal later supersession') {
        const later = {
          ...successor,
          runId: 'synthetic-third-daily',
          mode: { kind: 'revise' as const, expectedRunId: successor.runId },
        };
        expect(
          await store.save({ ...later, historicalDisplayProof: proof(later) }),
        ).toEqual({ status: 'saved' });
        await expect(
          store.lookup(candidate.context.identity),
        ).resolves.toMatchObject({
          status: 'saved',
          runId: later.runId,
        });
        expect(await read()).toEqual(original);
        expect(unopened).not.toHaveBeenCalled();
        return;
      }
      if (
        scenario === 'missing predecessor receipt' ||
        scenario === 'missing successor receipt'
      ) {
        // Being replaced is enough: the older, narrower receipt is optional.
        expect(unopened).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'generic active freshness') {
        await database.transaction(tx =>
          invalidateDailyReportRun(tx, successor.runId),
        );
        expect(
          (
            await database.execute(
              'SELECT id FROM conversation_invalid_summaries WHERE id=?',
              [successor.runId],
            )
          ).rows,
        ).toEqual([{ id: successor.runId }]);
        expect(await read()).toEqual(original);
        expect(unopened).not.toHaveBeenCalled();
        return;
      }
      if (
        scenario === 'native lock during renewal' ||
        scenario === 'native generation change'
      ) {
        const renewal = await attemptRejectedDailyArchiveRenewal(
          row,
          reader,
          () => owner,
          scenario === 'native lock during renewal'
            ? null
            : '00000000-0000-4000-8000-000000000002',
        );
        expect(renewal.opened).not.toHaveBeenCalled();
        expect(renewal.sample).toHaveBeenCalledTimes(2);
        expect(unopened).not.toHaveBeenCalled();
        return;
      }
      if (scenario === 'source deletion') {
        await createRecordRepository(database).delete(
          'health_observation',
          candidate.lineage[0]!.localId,
        );
        expect(await find()).toBeDefined();
        expect(await read()).toEqual(original);
        expect(unopened).not.toHaveBeenCalled();
        return;
      } else if (scenario === 'retired owner') {
        owner = false;
      } else if (scenario === 'different database') {
        const foreign: SqlDatabase = {
          execute: jest.fn(async () => {
            throw Error('Wrong database read');
          }),
          transaction: jest.fn(async () => {
            throw Error('Wrong transaction');
          }),
        };
        const other = createGeneratedReportReader(
          foreign,
          dependencies,
          value => value === foreign,
        );
        expect(await read(other)).toBeNull();
        expect(foreign.execute).not.toHaveBeenCalled();
        expect(foreign.transaction).not.toHaveBeenCalled();
        expect(await read()).not.toBeNull();
        return;
      } else {
        const changed = scenario.startsWith('successor')
          ? successor.runId
          : candidate.runId;
        if (scenario.endsWith('replacement'))
          await database.execute(
            "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.fixtureChanged',1) WHERE id=?",
            [changed],
          );
        else await store.invalidate(changed);
      }
      // What happens to the newer report never changes the older saved text.
      if (scenario.startsWith('successor')) {
        expect(await read()).toEqual(original);
        return;
      }
      expect(await read()).toBeNull();
      expect(unopened).not.toHaveBeenCalled();
    }),
);
