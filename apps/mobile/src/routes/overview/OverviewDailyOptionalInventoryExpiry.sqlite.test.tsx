import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  reportObservation,
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import { identity } from './testSupport/overviewDailyArtifactTestFixture';
import {
  optionalDailyDocumentRace,
  optionalInventoryDocumentId,
  optionalInventorySourceText,
} from './testSupport/dailyOptionalDocumentExpiryFixture';

const healthOnlyCoverage = {
  source: 'medical_document',
  status: 'unknown',
  limitationCodes: ['document_inventory_unavailable'],
};
const body = 'overview-artifact-daily-report-body';

test.each([
  ['persistent in-day lock', 'saved', 2],
  ['in-day lock clears after writer', 'saved', 2],
  ['outside-day inventory count locked', 'saved', 2],
  ['in-day lock clears before writer', 'saved', 2],
  ['used document withdrawn while outside count locked', 'missing', 2],
  ['used health withdrawn after writer', 'missing', 2],
  ['required health read locked', 'missing', 1],
] as const)(
  '%s: mounted Daily publishes only the admitted owned source subset',
  async (scenario, expected, maxCalls) => {
    const race = await optionalDailyDocumentRace(scenario);
    const { fixture, result: faults } = race;
    const { database, generate } = fixture;
    let ui: Awaited<ReturnType<typeof render>> | undefined;
    try {
      ui = await render(race.entry());
      await fireEvent.press(
        await screen.findByTestId('overview-artifact-daily-report-create'),
      );
      await waitFor(() =>
        expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1),
      );
      const read = fixture.services.sendRagMessage.mock.results[0]?.value;
      if (!read) throw new Error('Missing the current mounted send.');
      await act(async () => {
        await read;
      });
      const sent = await read;
      if (!sent) throw new Error('Missing the mounted result.');
      const stored = await createDailyReportStorage(database).lookup(
        identity,
        undefined,
        'saved-source',
      );
      expect(faults.rejected).toBeGreaterThan(0);
      expect(generate.mock.calls.length).toBeLessThanOrEqual(maxCalls);

      if (expected === 'missing') {
        expect(stored.status).not.toBe('saved');
        expect(sent.status).toBe('failure');
        expect(screen.queryByTestId(body)).toBeNull();
        expect(
          (
            await database.execute(
              'SELECT active_run_id FROM daily_report_heads',
            )
          ).rows,
        ).toHaveLength(0);
        if (scenario === 'used health withdrawn after writer') {
          expect(faults.sawWriter).toBe(true);
          expect(
            await fixture.repository.get(
              'health_observation',
              reportObservation.id,
            ),
          ).toBeNull();
        } else if (
          scenario === 'used document withdrawn while outside count locked'
        ) {
          expect(faults.sawWriter).toBe(true);
          expect(
            await fixture.repository.get(
              'source_record',
              optionalInventoryDocumentId,
            ),
          ).toBeNull();
        } else expect(faults.sawWriter).toBe(false);
        return;
      }

      if (
        stored.status !== 'saved' ||
        sent.status !== 'answer' ||
        !faults.sawWriter
      )
        throw new Error(
          'Synthetic mounted boundary: ' +
            JSON.stringify({
              scenario,
              status: stored.status,
              outcome: sent.status,
              kind: sent.status === 'failure' ? sent.kind : undefined,
              ...faults,
            }),
        );
      expect(await screen.findByTestId(body)).toBeVisible();
      expect(
        stored.context.sourceSnapshot.records.some(
          row => row.recordId === reportObservation.id,
        ),
      ).toBe(true);
      const linkedDocument = stored.lineage.some(
        row => row.kind === 'source_record' || row.kind === 'evidence_span',
      );
      if (scenario === 'outside-day inventory count locked') {
        expect(linkedDocument).toBe(true);
        expect(
          stored.report.coverage.some(item =>
            item.limitationCodes.includes('documents_outside_day'),
          ),
        ).toBe(false);
        expect(stored.report.coverage).toContainEqual(
          expect.objectContaining({
            source: 'medical_document',
            status: 'partial',
            limitationCodes: expect.arrayContaining([
              'document_outside_day_count_unavailable',
            ]),
          }),
        );
      } else if (scenario === 'in-day lock clears before writer') {
        expect(linkedDocument).toBe(true);
        expect(stored.report.coverage).toContainEqual(
          expect.objectContaining({
            source: 'medical_document',
            status: 'available',
          }),
        );
      } else {
        expect(linkedDocument).toBe(false);
        expect(stored.report.coverage).toContainEqual(healthOnlyCoverage);
        if (scenario === 'in-day lock clears after writer')
          expect(faults.recovered).toBe(0);
      }
      await ui.unmount();
      race.restoreSql();
      ui = await render(race.entry());
      expect(await screen.findByTestId(body)).toBeVisible();
      expect(generate).toHaveBeenCalledTimes(2);
      expect(
        await fixture.reportStorage.lookup(identity, undefined, 'saved-source'),
      ).toEqual(stored);
      if (scenario === 'in-day lock clears after writer') {
        const next = await reportService(database, fixture.model, {
          createRunId: () => 'synthetic-recovered-next-attempt',
        })({
          ...reportRequest(),
          mode: { kind: 'revise', expectedRunId: stored.runId },
        });
        expect(next).toMatchObject({
          status: 'completed',
          report: {
            coverage: expect.arrayContaining([
              expect.objectContaining({
                source: 'medical_document',
                status: 'available',
              }),
            ]),
          },
        });
        expect(JSON.stringify(generate.mock.calls.at(-1))).toContain(
          optionalInventorySourceText,
        );
      }
    } finally {
      await ui?.unmount();
      race.close();
    }
  },
);
