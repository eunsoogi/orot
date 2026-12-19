import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readSavedDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import { parseReportModelResponse } from '../dailyReportModelAnalysis';
import type { AppleNativeSchema } from '../../../providers/apple/schema';
import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import {
  dailyQuoteDecorationFixture,
  noRelevantQuoteCases,
  scriptDailyNoRelevantQuote,
} from '../testSupport/dailyNoRelevantDocumentQuoteFixture';

const runId = 'synthetic-daily-no-quote';

const quoteRangeSchema = (schema: AppleNativeSchema | undefined) =>
  schema?.kind === 'object'
    ? schema.properties.find(property => property.name === 'ranges')?.schema
    : undefined;

afterEach(() => jest.restoreAllMocks());

test.each(noRelevantQuoteCases)(
  'Daily uses an owned optional no-quote outcome safely (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const database = connection.database;
      const fixture = await prepareDailyAppleOwnerFixture(
        database,
        dailyQuoteDecorationFixture(mode),
      );
      const { controller, excerpt, supplement, originalSources, readSources } =
        fixture;
      const {
        option,
        provider,
        modelId,
        stream,
        generate,
        dispatches,
        databaseCurrent,
        quoteSchema,
        writerDocumentFact,
      } = scriptDailyNoRelevantQuote(fixture, runId, mode);
      const authorize = jest.fn();
      const resolveSelected = jest.fn(async () => ({
        status: 'ready' as const,
        option,
        provider,
        modelId,
        selection: { providerId: provider.id, modelId },
        recipient: 'on-device',
        remoteProcessing: false,
        onDeviceSelectionWitness: {
          isCurrent: () => true,
          subscribe: () => () => {},
        },
      }));
      const service = createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        openNativeDailyDocumentOwner: dailyDocumentOwner(databaseCurrent),
        resolveSelected,
        consent: { authorize },
      });
      const result = await service(reportRequest(controller.signal));
      const persisted = await readAtomicReportPersistence(database, runId);
      const retainedDocument = mode === 'select decoration and blood pressure';
      const completes =
        retainedDocument ||
        mode === 'select decorative only' ||
        mode === 'select existing evidence' ||
        mode === 'cite skipped index in analysis';
      const finalDispatched =
        completes ||
        mode === 'select skipped index' ||
        mode === 'select skipped decoration' ||
        mode === 'select foreign index';
      expect(dispatches).toEqual([
        'DailyReportResult',
        'DailyDocumentQuoteRanges',
        ...(finalDispatched ? ['DailyReportResult'] : []),
      ]);
      expect(generate).toHaveBeenCalledTimes(finalDispatched ? 3 : 2);
      expect(stream).not.toHaveBeenCalled();
      expect(authorize).not.toHaveBeenCalled();
      expect(resolveSelected).toHaveBeenCalledTimes(1);
      expect(await readSources()).toEqual(originalSources);
      if (dailyQuoteDecorationFixture(mode) && finalDispatched) {
        const selected = writerDocumentFact();
        expect(selected?.split('\\n').at(-1)).toBe(
          JSON.stringify(
            retainedDocument
              ? { exactExcerptQuotes: [supplement] }
              : { exactExcerptQuotes: [], selectableAsEvidence: false },
          ),
        );
      }
      if (!completes) {
        expect(result.status).toBe('failed');
        expect(persisted).toEqual({ heads: [], row: [] });
        return;
      }
      expect(quoteRangeSchema(quoteSchema())).toMatchObject({
        kind: 'array',
        minimumElements: 0,
        maximumElements: 2,
      });
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') throw new Error('Daily did not save.');
      expect(persisted.heads).toHaveLength(1);
      expect(persisted.row).toHaveLength(1);
      expect(
        result.report.observations.flatMap(item => item.sourceReferences),
      ).toContainEqual({
        source: 'health_observation',
        recordId: reportObservation.id,
      });
      const references = [
        ...result.report.observations,
        ...result.report.supportedContext,
      ].flatMap(item => item.sourceReferences);
      const originalExcerpt = {
        source: 'evidence_span',
        recordId: excerpt.id,
      };
      if (retainedDocument) expect(references).toContainEqual(originalExcerpt);
      else expect(references).not.toContainEqual(originalExcerpt);
      if (!retainedDocument)
        expect(JSON.stringify(result.report)).not.toContain(supplement);
      expect(JSON.stringify(result.report)).not.toContain(
        'Unsupported summary.',
      );
      expect(
        (await readSavedDailyReportArtifact(database, runId))?.report,
      ).toEqual(result.report);
      expect(generate).toHaveBeenCalledTimes(3);
    } finally {
      connection.close();
    }
  },
);

test('a guidance-only selection cannot substitute the skipped first excerpt', () => {
  const selected = { indexes: [1] };
  const guidance = { text: 'Reviewed guidance.', role: 'guidance' as const };
  expect(
    parseReportModelResponse(
      selected,
      [
        {
          text: 'Owned excerpt with no usable quote.',
          unavailableAsEvidence: true,
        },
        guidance,
      ],
      true,
    ),
  ).toBeNull();
  expect(
    parseReportModelResponse(
      selected,
      [{ text: 'An available observation.' }, guidance],
      true,
    ),
  ).toEqual({ indexes: [1], analysis: [] });
});
