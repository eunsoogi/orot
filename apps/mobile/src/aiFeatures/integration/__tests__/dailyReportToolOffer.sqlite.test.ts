import { streamFromComplete } from '../testSupport/streamFromComplete';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  conversationToolDeclarations,
  conversationToolIds,
} from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import * as apple from '../../../providers/apple/nativeBridge';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { dailyReadPolicy } from '../dailyReportReadPolicy';
import { createDailyReportService } from '../dailyReportService';
import {
  describeDailyReportToolRequest,
  offerDailyReportTools,
} from '../dailyReportToolOffer';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { changeDeclaration } from '../../../conversationTools/changeDeclaration';
import { materialConceptWord } from '../materialWords';

afterEach(() => jest.restoreAllMocks());

const ALL_SHARED_READS: string[] = [
  appDataReads.health,
  appDataReads.personal,
  appDataReads.memory,
  appDataReads.documents,
  appDataReads.generated,
  appDataReads.conversation,
  appDataReads.research,
  appDataReads.personalSource,
  appDataReads.memorySource,
];
/** The complete shared list without search consent, the report's reads first. */
const COMPLETE_LIST = [
  ...ALL_SHARED_READS,
  ...Object.values(conversationToolDeclarations)
    .filter(
      ({ id, requires }) =>
        !ALL_SHARED_READS.includes(id) &&
        // Only a conversation changes memories and records.
        id !== changeDeclaration.name &&
        !(requires as readonly string[]).includes('search-consent'),
    )
    .map(({ id }) => id),
];

test('AC2, AC4 & AC5: shared builder parity, zero { index } schemas, zero requires- placeholders, and no search without consent', async () => {
  expect(Object.keys(dailyReadPolicy).sort()).toEqual(
    Object.values(appDataReads).sort(),
  );
  expect(
    Object.values(dailyReadPolicy).filter(rule => rule.startsWith('requires-')),
  ).toEqual([]);

  const fullOnDevice = offerDailyReportTools({
    toolCalling: true,
    extendedReadConsent: true,
    boundScope: '2035-01-01@UTC',
  });
  const sharedCheck = offerConversationTools(
    describeDailyReportToolRequest({
      toolCalling: true,
      extendedReadConsent: true,
      boundScope: '2035-01-01@UTC',
    }),
  );
  expect(fullOnDevice.offer.offered).toEqual(sharedCheck.offered);
  expect(fullOnDevice.definitions.map(tool => tool.name)).toEqual(
    COMPLETE_LIST,
  );
  for (const tool of fullOnDevice.definitions) {
    const props = (tool.inputSchema.properties ?? {}) as Record<
      string,
      unknown
    >;
    expect(props).not.toHaveProperty('index');
  }

  for (const extendedReadConsent of [true, false]) {
    const { offer, declaredResults } = offerDailyReportTools({
      toolCalling: true,
      extendedReadConsent,
    });
    for (const id of [
      conversationToolIds.web,
      conversationToolIds.literature,
    ]) {
      expect(offer.offers(id)).toBe(false);
      expect(offer.excluded).toContainEqual(
        expect.objectContaining({
          id,
          precondition: 'search-consent',
          reason: 'consent-absent',
        }),
      );
    }
    for (const decl of Object.values(conversationToolDeclarations)) {
      if (decl.kind !== 'action' || decl.id === changeDeclaration.name)
        continue;
      // A report has no user statement or shown result to save.
      expect(offer.offers(decl.id)).toBe(true);
      expect(declaredResults.get(decl.id)).toEqual({
        status: 'nothing_to_act_on',
        reason: expect.any(String),
      });
    }
  }

  for (const hasDeferredDocument of [false, true]) {
    await withReopenableDatabase(async connection => {
      const { database } = connection;
      await prepareReportDatabase(database);
      const deferred = 'Synthetic deferred document data. '.repeat(24);
      if (hasDeferredDocument)
        await saveSyntheticDocument(
          database,
          syntheticCheckupDocument(
            undefined,
            'Synthetic Daily document',
            deferred,
          ),
          '2035-01-01T00:00:00+00:00',
          '2035-01-01T06:00:00.000Z',
        );
      const option = createAppleSelectionOption('available', 8192, true);
      const { provider, modelId } = option;
      jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('1');
      const bridge = apple.appleFoundationModelsNativeBridge;
      jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
        status: 'available',
        nativeContextAdmission: true,
        contextWindowTokens: 8192,
      });
      let capturedWire: ReturnType<typeof serializeAppleRequest> | undefined;
      streamFromComplete(bridge);
      jest.spyOn(bridge, 'generate').mockImplementation(async request => {
        capturedWire = serializeAppleRequest(request);
        const facts = request.messages.flatMap(message => {
          if (message.role !== 'user' || typeof message.content !== 'string')
            return [];
          try {
            return (
              (
                JSON.parse(message.content) as {
                  facts?: {
                    index: number;
                    text: string;
                    evidenceIds?: string[];
                  }[];
                }
              ).facts ?? []
            );
          } catch {
            return [];
          }
        });
        const observation = facts.find(
          fact =>
            fact.evidenceIds?.length &&
            fact.text.includes(materialConceptWord(reportObservation.concept)),
        );
        if (!observation) throw new Error('Missing checked observation');
        return {
          text: JSON.stringify({
            type: 'result',
            value: { indexes: [observation.index] },
          }),
          finishReason: 'complete',
          toolCalls: [],
        };
      });
      const outcome = await createDailyReportService({
        database,
        openNativeDailyDocumentOwner: dailyDocumentOwner(() => true),
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'synthetic-on-device-9-tools',
        resolveSelected: async () => ({
          status: 'ready',
          option,
          provider,
          modelId,
          selection: { providerId: provider.id, modelId },
          remoteProcessing: false,
          recipient: 'on-device',
          onDeviceSelectionWitness: {
            isCurrent: () => true,
            subscribe: () => () => {},
          },
        }),
        consent: { authorize: async () => 'renewal_required' },
      })(reportRequest());
      expect(outcome.status).toBe('completed');
      expect([...capturedWire!.toolNames].sort()).toEqual(
        [...COMPLETE_LIST].sort(),
      );
      expect(capturedWire?.prompt).not.toContain(deferred);
    });
  }
});
