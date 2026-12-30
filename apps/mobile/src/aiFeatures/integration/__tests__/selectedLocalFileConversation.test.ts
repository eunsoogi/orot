import {
  localFileCitationFor,
  moveLocalFileCitation,
} from '../../../ragConversation/ephemeralLocalFileCitations';
import { providerSuccess } from '@orot/model-runtime';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { withRecordings } from '../testSupport/selectedRecordingSqliteFixture';

test.each(['on-device', 'PCC', 'unavailable', 'revoked'] as const)(
  'only a current file with the permission its model needs enters the shared graph: %s',
  mode =>
    withRecordings(async data => {
      const fake = publicEvidenceFixture();
      const provider =
        mode === 'PCC'
          ? applePrivateCloudComputeProvider
          : appleFoundationModelsProvider;
      let current = mode !== 'unavailable';
      const response = {
        text: JSON.stringify({
          type: 'result',
          value: {
            answerKind: 'grounded',
            answer: 'The document lists 37 synthetic items.',
          },
          citations: ['e1'],
        }),
        finishReason: 'complete' as const,
        toolCalls: [],
      };
      const output = providerSuccess(response);
      const stream = jest
        .spyOn(appleFoundationModelsProvider, 'stream')
        .mockImplementation(async function* () {
          if (mode === 'revoked') current = false;
          yield providerSuccess({ type: 'completed', response });
        });
      const generate = jest
        .spyOn(appleFoundationModelsProvider, 'generate')
        .mockImplementation(async () => {
          if (mode === 'revoked') current = false;
          return output;
        });
      const records = jest.spyOn(data, 'readCandidates');
      const retain = jest.fn();
      const search = jest.fn();
      const modelId = APPLE_FOUNDATION_MODEL_SELECTION_ID;
      const selected = {
        ...fake.selected,
        provider,
        option: {
          ...fake.selected.option,
          provider,
          modelId,
          privacyBoundary:
            mode === 'PCC'
              ? ('selected-context-remote' as const)
              : ('on-device' as const),
        },
        selection: { providerId: provider.id, modelId },
        modelId,
        remoteProcessing: mode === 'PCC',
        recipient: 'on-device',
        onDeviceSelectionWitness: {
          isCurrent: () => current,
          subscribe: () => () => {},
        },
      };
      const service = createRagConversationService({
        consent: fake.consent,
        queryConsent: { authorize: async () => 'authorized' },
        externalEvidence: { search },
        registry: new LocalEvidenceReferenceRegistry(),
        ragRunner: runRagConversationTurn,
        loadLocalData: async () => data,
        selectedAi: async () => selected,
      });
      try {
        const result = await service(
          'How many items are in the attached file?',
          [],
          fake.controller.signal,
          {
            inputOrigin: 'composer',
            onRetentionCandidate: retain,
            selectedLocalFile: {
              sourceId: 'private-receipt',
              contentHash: 'sha256:' + 'a'.repeat(64),
              mediaType: 'application/pdf',
              // PCC arrives here without the file permission it needs.
              route: {
                selected,
                current: () => current,
                subscribe: () => () => {},
              },
              sections: [
                {
                  pageNumber: 1,
                  text: 'Private fixture: exactly 37 synthetic items.',
                },
              ],
              signal: fake.controller.signal,
              isCurrent: () => current,
              protectedCurrent: async () => current,
              citationProtection: async viewCurrent => current && viewCurrent(),
            },
          },
        );
        expect(records).not.toHaveBeenCalled();
        expect(search).not.toHaveBeenCalled();
        const captured = [...stream.mock.calls, ...generate.mock.calls].map(
          call => call[0],
        );
        if (mode === 'on-device') {
          expect(result).toMatchObject({ status: 'answer' });
          // Exactly what may be stored: no receipt, content hash or text.
          expect(retain.mock.calls.map(([candidate]) => candidate)).toEqual([
            {
              question: 'How many items are in the attached file?',
              answer: result.status === 'answer' && result.answer,
              providerId: provider.id,
              modelId,
              attachedFile: { mediaType: 'application/pdf', cited: true },
              sources: [],
              citations: [],
            },
          ]);
          const row = {};
          moveLocalFileCitation(result, row);
          expect(
            await localFileCitationFor(row)?.open(
              fake.controller.signal,
              () => true,
            ),
          ).toEqual([
            {
              pageNumber: 1,
              text: 'Private fixture: exactly 37 synthetic items.',
            },
          ]);
          expect(JSON.stringify(row)).toBe('{}');
          expect(captured).not.toHaveLength(0);
          expect(JSON.stringify(captured)).toContain(
            'exactly 37 synthetic items',
          );
          expect(JSON.stringify(captured)).not.toContain('private-receipt');
          expect(result).toMatchObject({
            status: 'answer',
            answer: expect.stringContaining(
              'The document lists 37 synthetic items.',
            ),
          });
        } else if (mode === 'revoked') {
          // The answer had arrived before the file was given up.
          expect(result).toMatchObject({ status: 'answer' });
          expect(retain).toHaveBeenCalledTimes(1);
        } else {
          expect(result.status).toBe('failure');
          expect(retain).not.toHaveBeenCalled();
          expect(captured).toHaveLength(0);
        }
      } finally {
        stream.mockRestore();
        generate.mockRestore();
      }
    }),
);
