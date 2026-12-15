import {
  ordinaryDailyBridge,
  singleObservationCall,
} from '../testSupport/dailyReadAppleProvider';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createDailyReportService } from '../dailyReportService';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import type { DailyReportNativeDocumentOwner } from '../dailyReportTypes';

const preview = 'A'.repeat(500);
const tail = 'Synthetic supplementary note.';
const runId = 'synthetic-daily-document-run';
const final: LanguageModelResponse = {
  text: '{"indexes":[0]}',
  finishReason: 'complete',
  toolCalls: [],
};

const noAdmission = [
  'pcc',
  'arbitrary-model',
  'wrong-option-model',
  'wrong-option-provider',
] as const;

test.each([
  'local',
  'health-only',
  'old-date',
  'deleted',
  'retired',
  'wrong-index',
  ...noAdmission,
] as const)(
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
      if (mode !== 'health-only')
        await saveSyntheticDocument(
          connection.database,
          document,
          mode === 'old-date'
            ? '2034-12-31T00:00:00+00:00'
            : '2035-01-01T00:00:00+00:00',
          at,
        );
      const [excerpt] = makeMedicalDocumentEvidenceSpans(document, at);
      if (!excerpt) throw new Error('Missing synthetic excerpt.');
      const remoteProcessing = mode === 'pcc';
      const denied = noAdmission.some(candidate => candidate === mode);
      let selectedCurrent = true;
      const requests: LanguageModelRequest[] = [];
      let selectedIndex: number | undefined;
      const dispatch: DailyReportNativeDocumentOwner['dispatch'] = async (
        request,
        _signal,
        reprove,
      ) => {
        if (!(await reprove()))
          throw new Error('Retired synthetic native handoff.');
        const wire = serializeAppleRequest(request);
        expect(wire.nativeResponseSchema?.kind).toBe('object');
        expect(wire.nativeToolChoice).toBe('auto');
        requests.push(request);
        if (mode === 'health-only') {
          if (requests.length === 2) return final;
          return singleObservationCall();
        }
        if (mode === 'old-date') {
          expect(request.tools?.map(tool => tool.name)).toEqual([
            'local-health-context',
          ]);
          expect(JSON.stringify(request)).not.toContain(tail);
          return final;
        }
        if (request.responseFormat?.name === 'DailyDocumentQuoteRanges') {
          const quote = request.messages.at(-1);
          if (quote?.role !== 'user' || typeof quote.content !== 'string')
            throw new Error('Missing authorized document quote offer.');
          const { text } = JSON.parse(quote.content) as { text: string };
          const start = text.lastIndexOf(tail);
          if (start < 0) throw new Error('Missing exact approved quote.');
          return {
            ...final,
            text: '',
            structuredOutput: {
              ranges: [{ start, end: start + tail.length }],
            },
          };
        }
        if (requests.length === 3)
          return {
            ...final,
            text: '',
            structuredOutput: { indexes: [selectedIndex!] },
          };
        const admitted = request.messages.find(
          message => message.role === 'user',
        );
        if (admitted?.role !== 'user' || typeof admitted.content !== 'string')
          throw new Error('Missing original Daily prompt.');
        const facts: { index: number; text: string }[] = JSON.parse(
          admitted.content,
        ).facts;
        selectedIndex = facts.find(fact =>
          fact.text.includes('"textRequiresRead":true'),
        )?.index;
        if (selectedIndex === undefined)
          throw new Error('Missing already admitted document fact.');
        if (mode === 'deleted')
          await createRecordRepository(connection.database).delete(
            'evidence_span',
            excerpt.id,
          );
        if (mode === 'retired') selectedCurrent = false;
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'synthetic-native-call',
              name: 'local-medical-documents',
              arguments: {
                index: mode === 'wrong-index' ? 9999 : selectedIndex,
              },
            },
          ],
        };
      };
      const openNativeDailyDocumentOwner = jest.fn(() => ({
        current: () => true,
        retire: jest.fn(),
        dispatch,
      }));
      const { ordinary, bridge } = ordinaryDailyBridge(final);
      const provider = new AppleFoundationModelsProvider(
        bridge,
        remoteProcessing ? 'private-cloud-compute' : 'on-device',
      );
      const optionProvider =
        mode === 'wrong-option-provider'
          ? new AppleFoundationModelsProvider(bridge)
          : provider;
      const modelId = remoteProcessing
        ? 'apple-private-cloud-compute-default'
        : mode === 'arbitrary-model'
          ? 'synthetic-arbitrary-local-model'
          : APPLE_FOUNDATION_MODEL_SELECTION_ID;
      const service = createDailyReportService({
        database: connection.database,
        openNativeDailyDocumentOwner,
        consent: { authorize: async () => 'authorized' },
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
        expect(JSON.stringify(requests[0])).not.toContain(preview);
        expect(JSON.stringify(requests[0])).not.toContain(tail);
        expect(requests[1]?.tools?.map(t => t.name)).toEqual([
          'local-health-context',
        ]);
        expect(requests[1]?.responseFormat?.name).toBe(
          'DailyDocumentQuoteRanges',
        );
        expect(requests[1]?.messages).toContainEqual({
          role: 'tool',
          toolCallId: 'synthetic-native-call',
          result: { index: selectedIndex, quoteSelectionPending: true },
        });
        expect(JSON.stringify(requests[1])).toContain(preview);
        expect(JSON.stringify(requests[1])).toContain(tail);
        expect(JSON.stringify(requests[2])).toContain('exactExcerptQuotes');
        expect(JSON.stringify(requests[2])).toContain(tail);
        expect(JSON.stringify(requests[2])).not.toContain(preview);
        expect(
          requests[2]?.messages.some(message => message.role === 'tool'),
        ).toBe(false);
        expect(persisted.heads).toHaveLength(1);
        if (result.status !== 'completed')
          throw new Error('Missing saved report.');
        expect(result.report.observations).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              sourceReferences: expect.arrayContaining([
                { source: 'evidence_span', recordId: excerpt.id },
              ]),
            }),
          ]),
        );
        expect(JSON.stringify(result.report)).not.toContain(tail);
      } else if (mode === 'health-only') {
        expect(result.status).toBe('completed');
        expect(requests[0]?.tools?.map(tool => tool.name)).toEqual([
          'local-health-context',
        ]);
        expect(requests[1]?.messages.at(-1)).toMatchObject({
          role: 'tool',
          toolCallId: 'only',
          result: { items: [{ index: 0, kind: 'health_observation' }] },
        });
        expect(requests[1]?.tools).toBeUndefined();
      } else if (mode === 'old-date') {
        expect(result.status).toBe('completed');
        expect(requests).toHaveLength(1);
      } else if (denied) {
        expect(result.status).toBe('completed');
        expect(openNativeDailyDocumentOwner).not.toHaveBeenCalled();
        expect(requests).toHaveLength(0);
        expect(ordinary).toHaveBeenCalledTimes(1);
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
