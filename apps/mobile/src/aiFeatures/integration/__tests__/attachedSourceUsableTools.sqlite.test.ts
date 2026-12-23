import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createLocalQueryProbeFixtures } from '../../../../e2e/localRecordQueryProbeFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { expectToolsNamedOnce } from '../../../conversationTools/testSupport/endlessToolCalls';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import {
  chosen,
  withRecordings,
} from '../testSupport/selectedRecordingSqliteFixture';

jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
  ),
);

const live = { isCurrent: () => true, signal: new AbortController().signal };
const confirmed = {
  ...live,
  confirm: async () => true,
  holdRevision: async () => ({ current: () => true, dispose: () => {} }),
};
const saved = {
  sourceId: 'synthetic-saved',
  type: 'symptom_summary' as const,
  revision: 'synthetic-revision',
};
const observation = createLocalQueryProbeFixtures().healthRows[4]!;

const transcriptRead = 'local-saved-recording-transcript';
const readMaterial = jest.fn();

/** Each attachment, and the one listed tool that can read it. */
const attachments: readonly [
  string,
  Partial<RagConversationObserver>,
  string | undefined,
][] = [
  [
    'attached recording question',
    { selectedRecordingTranscript: { ...live, sourceId: chosen } },
    transcriptRead,
  ],
  [
    'attached saved material question',
    {
      selectedMaterial: {
        ...confirmed,
        identity: () => saved,
        read: readMaterial,
      },
    },
    appDataReads.generated,
  ],
  [
    'attached health records question',
    {
      selectedHealthRecords: {
        ...confirmed,
        records: [
          { kind: 'health_observation', id: observation.id, revision: 'r1' },
        ],
      },
    },
    undefined,
  ],
];

test.each(attachments)(
  '%s names its own reader after a refused tool, and the model that calls it next gets it run',
  (_question, observer, reader) =>
    withRecordings(
      async data => {
        const fake = publicEvidenceFixture();
        const readTranscript = jest.spyOn(data, 'readCandidates');
        const requests: LanguageModelRequest[] = [];
        const usable = reader ? [reader] : [];
        const generate = async (request: LanguageModelRequest) => {
          const index = requests.push(request);
          const name = [appDataReads.memory, ...usable][index - 1];
          const toolCalls = name
            ? [{ id: `call-${index}`, name, arguments: { query: 'selected' } }]
            : [];
          const finishReason = name ? 'tool_calls' : 'complete';
          // Nothing had run when the model learned which tool can act.
          if (index === 2) {
            expect(readTranscript).not.toHaveBeenCalled();
            expect(readMaterial).not.toHaveBeenCalled();
          }
          return providerSuccess({ text: '', finishReason, toolCalls });
        };
        const { provider } = fake.selected;
        const send = createRagConversationService({
          consent: {
            ...fake.consent,
            isAuthorizationCurrent: () => true,
            subscribeAuthorizationInvalidation: () => () => {},
          },
          queryConsent: { authorize: async () => 'authorized' },
          externalEvidence: { search: jest.fn() },
          loadLocalData: async () =>
            ({
              ...data,
              readSelectedHealthRecords: async () => ({
                records: [{ kind: 'health_observation', record: observation }],
                dependencies: [],
              }),
              summaryArtifactDiscovery: async () => ({
                read: async () => ({
                  metadata: {
                    id: saved.sourceId,
                    ...saved,
                    inputLineage: 'complete',
                  },
                  content: { hypotheses: [] },
                  sourceStatus: 'current',
                  sources: [],
                }),
              }),
            }) as never,
          selectedAi: async () => ({
            ...fake.selected,
            provider: {
              ...provider,
              generate,
              capabilities: {
                ...provider.capabilities,
                toolCalling: true,
                streaming: false,
                structuredOutput: false,
              },
            },
          }),
          registry: new LocalEvidenceReferenceRegistry(),
          ragRunner: runRagConversationTurn,
        });
        readMaterial.mockReset().mockResolvedValue({
          ...saved,
          content: 'Synthetic saved content',
        });
        await send('What does it say?', [], fake.controller.signal, {
          inputOrigin: 'composer',
          ...observer,
        });
        expect(requests[0]!.tools?.map(({ name }) => name)).toEqual(
          expect.arrayContaining([appDataReads.memory, ...usable]),
        );
        expect(JSON.stringify(requests[1])).toContain('outside_consent');
        expectToolsNamedOnce(requests, usable);
        expect(readTranscript).toHaveBeenCalledTimes(
          reader === transcriptRead ? 1 : 0,
        );
        expect(readMaterial).toHaveBeenCalledTimes(
          reader === appDataReads.generated ? 1 : 0,
        );
      },
      false,
      true,
    ),
);
