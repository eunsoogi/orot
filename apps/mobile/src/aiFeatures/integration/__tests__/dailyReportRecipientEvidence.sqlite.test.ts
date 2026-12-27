import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { HealthObservationSchema } from '@orot/domain';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createDailyReportService } from '../dailyReportService';
import type { SelectedAiResolution } from '../provider';

// Observe the exact approval and provider payloads without network traffic.
test.each([
  { name: 'keeps local evidence', remoteProcessing: false },
  { name: 'filters remote evidence', remoteProcessing: true },
  {
    name: 'rejects a remote reference to an omitted input',
    remoteProcessing: true,
    index: 1,
  },
  {
    name: 'does not send a document-only report',
    remoteProcessing: true,
    documentOnly: true,
  },
  {
    name: 'checks an out-of-window parent by identity',
    remoteProcessing: true,
    olderParent: true,
  },
])(
  '$name',
  async ({ remoteProcessing, index = 0, documentOnly, olderParent }) => {
    await withMigratedDatabase(async ({ database }) => {
      const document = syntheticCheckupDocument(
        undefined,
        'synthetic-recipient-scope.pdf',
        '합성 문서 검사 OCR_SENTINEL_789',
      );
      const older = olderParent ? '2035-03-09T09:00:00Z' : undefined;
      const repository = await saveSyntheticDocument(
        database,
        document,
        older,
        older,
      );
      if (!documentOnly) {
        const allowed = HealthObservationSchema.parse({
          id: 'synthetic-current-reading',
          effectiveAt: '2035-03-10T11:00:00Z',
          recordedAt: '2035-03-10T11:00:00Z',
          ingestedAt: '2035-03-10T11:00:00Z',
          provenance: { origin: 'user_reported', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          observationKind: 'measurement',
          concept: 'heart_rate',
          value: { kind: 'quantity', amount: 77, unit: 'count/min' },
        });
        await repository.put('health_observation', allowed);
        if (olderParent)
          await repository.put(
            'health_observation',
            HealthObservationSchema.parse({
              ...allowed,
              id: 'synthetic-document-derived-reading',
              provenance: {
                origin: 'user_reported',
                sourceRecordIds: [document.id],
              },
              concept: 'synthetic_parent_scoped_metric',
            }),
          );
      }
      const provider = new InMemoryFakeLanguageModelProvider({
        capabilities: { streaming: false },
        response: {
          text: encodeDailyGraphResult({ indexes: [index] }),
          toolCalls: [],
          finishReason: 'complete',
        },
      });
      const generate = jest.spyOn(provider, 'generate');
      const authorize = jest.fn(async () => 'authorized' as const);
      const service = createDailyReportService({
        database,
        now: () => '2035-03-10T12:00:00Z',
        createRunId: () => 'synthetic-recipient-scope',
        resolveSelected: async (): Promise<SelectedAiResolution> => ({
          status: 'ready',
          provider,
          modelId: 'synthetic',
          recipient: 'synthetic-recipient',
          remoteProcessing,
          selection: { providerId: provider.id, modelId: 'synthetic' },
          option: {
            provider,
            modelId: 'synthetic',
            displayName: 'Synthetic',
            privacyBoundary: remoteProcessing
              ? 'selected-context-remote'
              : 'on-device',
            availability: { status: 'available' },
          },
        }),
        consent: dailyTestConsent(authorize),
      });
      const result = await service({
        timeZone: 'UTC',
        scope: {},
        mode: { kind: 'reuse_or_generate' },
        signal: new AbortController().signal,
      });
      if (documentOnly) {
        expect(result).toMatchObject({
          status: 'failed',
          code: 'source_unavailable',
        });
        expect(generate).not.toHaveBeenCalled();
        expect(authorize).not.toHaveBeenCalled();
        return;
      }
      if (index > 0)
        expect(result).toMatchObject({
          status: 'failed',
          code: 'malformed_output',
        });
      else expect(result.status).toBe('completed');
      expect(generate).toHaveBeenCalledTimes(1);
      const wire = JSON.stringify(generate.mock.calls[0]?.[0]);
      expect(wire).toContain('77');
      expect(wire).not.toContain('synthetic_parent_scoped_metric');
      for (const marker of [document.displayName, 'OCR_SENTINEL_789']) {
        if (remoteProcessing) expect(wire).not.toContain(marker);
        else expect(wire).toContain(marker);
      }
      expect(authorize).toHaveBeenCalledTimes(remoteProcessing ? 1 : 0);
      if (remoteProcessing)
        expect(authorize).toHaveBeenCalledWith(
          expect.objectContaining({ payload: generate.mock.calls[0]?.[0] }),
        );
    });
  },
);
