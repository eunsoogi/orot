import '../../../storage/testSupport/scopedArtifactWriterNativeFixture';
import { createVisitHealthContext } from '../../../agent/visitQuestions/healthContext';
import { createVisitQuestionEvidenceRevalidator } from '../../../agent/visitQuestions/evidenceRevalidation';
import type { VisitQuestionEvidenceMetadata } from '../../../agent/visitQuestions/evidence';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { selectedVisitQuery } from '../../../agent/visitQuestions/selectedVisitQuery';
import { settledRecordMutation } from '../../../storage/protectedReadEpoch';
import { gate } from '../../../storage/testSupport/nativeTransactionOwnershipFixture';
import {
  fixture,
  request,
  inside,
  outside,
} from '../testSupport/scopedHealthActiveAliasFixture';

test.each(['outside', 'aba', 'appointment'] as const)(
  'rechecks original Visit appointment and period after final stamp loses a native epoch: %s',
  async mode => {
    const f = await fixture();
    const controller = new AbortController();
    const metadata = new Map<string, VisitQuestionEvidenceMetadata>();
    const context = createVisitHealthContext(
      f.read,
      metadata,
      undefined,
      controller.signal,
    );
    const entered = gate(),
      release = gate();
    let writer: Promise<void> | undefined;
    try {
      await f.repository.put('appointment', appointment);
      const batch = await context.tool.search(request(controller.signal));
      if ('status' in batch)
        throw new Error('Expected actual selected period.');
      expect(batch.items).toHaveLength(1);
      const stock = selectedVisitQuery(
        {
          queryNextConfirmedCalendarAppointment: async () => {
            throw new Error(
              'The exact selected appointment has its own query.',
            );
          },
          searchMemory: async () => {
            throw new Error('No memory citation.');
          },
        },
        f.repository,
        appointment.id,
      );
      let checks = 0;
      const revalidate = createVisitQuestionEvidenceRevalidator({
        appointment,
        currentTime: () => now,
        query: '',
        metadataByCitation: metadata,
        queryService: {
          ...stock,
          async queryNextConfirmedCalendarAppointment(time) {
            const result =
              await stock.queryNextConfirmedCalendarAppointment(time);
            if (++checks === 2) {
              writer = f.sqlite.database.transaction(async tx => {
                if (mode === 'outside')
                  await tx.execute(
                    'DELETE FROM health_observations WHERE id=?',
                    [outside.id],
                  );
                else if (mode === 'aba') {
                  await tx.execute(
                    'UPDATE health_observations SET effective_at=? WHERE id=?',
                    ['2026-10-03T01:00:00Z', inside.id],
                  );
                  await tx.execute(
                    'UPDATE health_observations SET effective_at=? WHERE id=?',
                    [inside.effectiveAt, inside.id],
                  );
                } else
                  await tx.execute(
                    "UPDATE appointments SET payload_json=json_set(payload_json,'$.status','cancelled') WHERE id=?",
                    [appointment.id],
                  );
                entered.release();
                await release.wait;
              });
              await Promise.race([
                entered.wait,
                writer.then(() => {
                  throw new Error('Writer settled before positive gate.');
                }),
              ]);
              expect(settledRecordMutation(f.sqlite.database)).toBeUndefined();
            }
            return result;
          },
        },
        repository: f.repository,
        buildChunks: async () => {
          throw new Error('No individual record citation.');
        },
        validateHealthContext: context.validate,
      });
      const validation = revalidate(batch.items);
      expect(
        await Promise.race([
          entered.wait.then(() => 'entered'),
          validation.then(() => 'settled'),
        ]),
      ).toBe('entered');
      expect(settledRecordMutation(f.sqlite.database)).toBeUndefined();
      release.release();
      await writer;
      expect(await validation).toBe(mode === 'outside');
      expect(checks).toBeGreaterThanOrEqual(3);
      if (mode === 'outside') expect(checks).toBe(4);
    } finally {
      release.release();
      await writer?.catch(() => {});
      await context.visitTools.disposeHealthContextProof();
      f.sqlite.close();
    }
  },
);
