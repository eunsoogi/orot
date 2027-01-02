import { dailyOfferedTools } from '../testSupport/dailyOfferedReads';
import { streamFromComplete } from '../testSupport/streamFromComplete';
import { ordinaryDailyBridge } from '../testSupport/dailyReadAppleProvider';
import {
  dailyDocumentToolCases,
  final,
  noAdmission,
  ownDailyNativeDocumentFixture,
  preview,
  runId,
  tail,
} from '../testSupport/dailyNativeDocumentToolFixture';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import {
  APPLE_FOUNDATION_MODEL_SELECTION_ID,
  createAppleSelectionOption,
} from '../../../providers/selection/options';
import * as apple from '../../../providers/apple/nativeBridge';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createDailyReportService } from '../dailyReportService';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { materialConceptWord } from '../materialWords';
afterEach(() => jest.restoreAllMocks());

test.each(dailyDocumentToolCases)(
  'uses the same Daily snapshot and local native owner for one supplemental document read (%s)',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(connection.database);
      const document = syntheticCheckupDocument(
        undefined,
        'Synthetic summary',
        preview + tail,
      );
      const at = '2035-01-01T06:00:00.000Z';
      if (mode !== 'health-only') {
        const exam =
          mode === 'old-date'
            ? '2034-12-31T00:00:00+00:00'
            : '2035-01-01T00:00:00+00:00';
        await saveSyntheticDocument(connection.database, document, exam, at);
      }
      const [excerpt] = makeMedicalDocumentEvidenceSpans(document, at);
      if (!excerpt) throw new Error('Missing synthetic excerpt.');
      const remoteProcessing = mode === 'pcc';
      const denied = noAdmission.some(candidate => candidate === mode);
      let selectedCurrent = true;
      const requests: LanguageModelRequest[] = [];
      const option = createAppleSelectionOption('available', 8192, true);
      const nativeBridge = apple.appleFoundationModelsNativeBridge;
      jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('7');
      jest.spyOn(nativeBridge, 'getAvailability').mockResolvedValue({
        status: 'available',
        nativeContextAdmission: true,
        contextWindowTokens: 8192,
      });
      const { dispatch, selectedIndex } = ownDailyNativeDocumentFixture({
        database: connection.database,
        excerptId: excerpt.id,
        mode,
        retire: () => {
          selectedCurrent = false;
        },
        requests,
      });
      const openNativeDailyDocumentOwner = jest.fn(
        dailyDocumentOwner(() => selectedCurrent),
      );
      const { ordinary, bridge: ordinaryBridge } = ordinaryDailyBridge({
        ...final,
        text: JSON.stringify(final.structuredOutput),
      });
      const unboundRequests: LanguageModelRequest[] = [];
      const unbound = async (request: LanguageModelRequest) => {
        expect(takeDailyAppleRequest(request)).toBeUndefined();
        unboundRequests.push(request);
        return ordinary();
      };
      const bridge = {
        ...ordinaryBridge,
        generate: unbound,
        async *stream(request: LanguageModelRequest) {
          yield {
            type: 'completed' as const,
            response: await unbound(request),
          };
        },
      };
      const provider = denied
        ? new AppleFoundationModelsProvider(
            bridge,
            remoteProcessing ? 'private-cloud-compute' : 'on-device',
          )
        : option.provider;
      const optionProvider =
        mode === 'wrong-option-provider'
          ? new AppleFoundationModelsProvider(bridge)
          : provider;
      streamFromComplete(nativeBridge);
      jest.spyOn(nativeBridge, 'generate').mockImplementation(dispatch);
      const modelId = remoteProcessing
        ? 'apple-private-cloud-compute-default'
        : mode === 'arbitrary-model'
          ? 'synthetic-arbitrary-local-model'
          : APPLE_FOUNDATION_MODEL_SELECTION_ID;
      const service = createDailyReportService({
        database: connection.database,
        openNativeDailyDocumentOwner,
        consent: dailyTestConsent(),
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        resolveSelected: async () => ({
          status: 'ready',
          provider,
          modelId,
          recipient: provider.id,
          remoteProcessing,
          selection: { providerId: provider.id, modelId },
          option: {
            ...(!denied ? option : {}),
            provider: optionProvider,
            modelId:
              mode === 'wrong-option-model' ? 'synthetic-other-model' : modelId,
            displayName: 'Synthetic Apple',
            privacyBoundary: remoteProcessing
              ? 'selected-context-remote'
              : 'on-device',
            availability: { status: 'available' },
          },
          onDeviceSelectionWitness: {
            isCurrent: () => selectedCurrent,
            subscribe: () => () => {},
          },
        }),
      });
      const result = await service(reportRequest());
      const persisted = await readAtomicReportPersistence(
        connection.database,
        runId,
      );
      if (mode === 'local') {
        expect(result.status).toBe('completed');
        expect(openNativeDailyDocumentOwner).toHaveBeenCalledTimes(1);
        expect(openNativeDailyDocumentOwner).toHaveBeenCalledWith(
          expect.objectContaining({ runId }),
        );
        expect(requests).toHaveLength(3);
        const [opening, quoteRequest, closing] = requests.map(request =>
          serializeAppleRequest(request),
        );
        expect(opening?.prompt).not.toContain(preview);
        expect(opening?.prompt).not.toContain(tail);
        expect(quoteRequest?.toolNames).toEqual([]);
        expect(quoteRequest?.nativeToolResults).toEqual([
          {
            toolCallId: 'synthetic-native-call',
            result: { index: selectedIndex(), quoteSelectionPending: true },
          },
        ]);
        expect(quoteRequest?.prompt).toContain(preview);
        expect(quoteRequest?.prompt).toContain(tail);
        expect(closing?.nativeToolResults).toEqual([]);
        expect(closing?.nativeToolCalls).toEqual([]);
        expect(closing?.prompt).toContain('exactExcerptQuotes');
        expect(closing?.prompt).toContain(tail);
        expect(closing?.prompt).not.toContain(preview);
        expect(persisted.heads).toHaveLength(1);
        if (result.status !== 'completed')
          throw new Error('Missing saved report.');
        expect(
          result.report.observations.flatMap(o => o.sourceReferences),
        ).toContainEqual({ source: 'evidence_span', recordId: excerpt.id });
        expect(JSON.stringify(result.report)).not.toContain(tail);
      } else if (mode === 'health-only') {
        expect(result.status).toBe('completed');
        expect(requests[0]?.tools?.map(t => t.name)).toEqual(dailyOfferedTools);
        const wire = serializeAppleRequest(requests[1]!);
        expect(wire.nativeToolResults).toMatchObject([
          {
            toolCallId: 'only',
            result: {
              evidenceIds: [expect.any(String)],
              coverage: [expect.objectContaining({ returnedCount: 1 })],
            },
          },
        ]);
        const user = requests[1]?.messages.find(
          message => message.role === 'user',
        );
        if (user?.role !== 'user' || typeof user.content !== 'string')
          throw new Error('Missing checked health fact.');
        const facts = JSON.parse(user.content).facts as {
          text: string;
          evidenceIds: string[];
        }[];
        expect(wire.nativeToolResults[0]?.result).toMatchObject({
          evidenceIds: facts.find(fact =>
            fact.text.includes(materialConceptWord(reportObservation.concept)),
          )?.evidenceIds,
        });
        expect(wire.prompt).not.toContain(reportObservation.id);
        expect(requests).toHaveLength(2);
      } else if (mode === 'deleted') {
        expect(result.status).toBe('completed');
        expect(persisted.heads).toHaveLength(1);
      } else if (mode === 'old-date') {
        expect(result.status).toBe('completed');
        expect(requests).toHaveLength(1);
      } else if (denied) {
        expect(result).toMatchObject({ status: 'completed' });
        expect(
          openNativeDailyDocumentOwner.mock.results.every(
            row => row.value === undefined,
          ),
        ).toBe(true);
        expect(requests).toHaveLength(0);
        expect(ordinary).toHaveBeenCalledTimes(1);
        expect(unboundRequests).toHaveLength(1);
        const wire = serializeAppleRequest(unboundRequests[0]!);
        expect(wire.toolNames).toEqual(dailyOfferedTools);
        expect(wire.prompt).not.toContain(preview);
        expect(wire.prompt).not.toContain(tail);
        expect(persisted.heads).toHaveLength(1);
      } else {
        expect(result.status).toBe('failed');
        expect(requests).toHaveLength(1);
        expect(persisted.heads).toHaveLength(0);
      }
      if (!denied) expect(ordinary).not.toHaveBeenCalled();
    } finally {
      connection.close();
    }
  },
);
