import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  conversationToolDeclarations,
  conversationToolIds,
} from '../../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../../conversationTools/conversationToolOffer';
import { generatedSaveDeclaration } from '../../../conversationTools/generatedSaveDeclarations';
import * as apple from '../../../providers/apple/nativeBridge';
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
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

afterEach(() => jest.restoreAllMocks());

const ALL_SHARED_READS = [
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

test('AC2, AC4 & AC5: shared builder parity, zero { index } schemas, zero requires- placeholders, and no search without consent', async () => {
  expect(Object.keys(dailyReadPolicy).sort()).toEqual(
    Object.values(appDataReads).sort(),
  );
  expect(
    Object.values(dailyReadPolicy).filter(rule => rule.startsWith('requires-')),
  ).toEqual([]);

  const fullOnDevice = offerDailyReportTools({
    toolCalling: true,
    onDevice: true,
    remoteProcessing: false,
    hasLinks: true,
    boundScope: '2035-01-01@UTC',
  });
  const sharedCheck = offerConversationTools(
    describeDailyReportToolRequest({
      toolCalling: true,
      onDevice: true,
      remoteProcessing: false,
      hasLinks: true,
      boundScope: '2035-01-01@UTC',
    }),
  );
  expect(fullOnDevice.offer.offered).toEqual(sharedCheck.offered);
  expect(fullOnDevice.definitions.map(tool => tool.name)).toEqual(
    ALL_SHARED_READS,
  );
  for (const tool of fullOnDevice.definitions) {
    const props = (tool.inputSchema.properties ?? {}) as Record<
      string,
      unknown
    >;
    expect(props).not.toHaveProperty('index');
  }

  for (const remoteProcessing of [false, true]) {
    const { offer } = offerDailyReportTools({
      toolCalling: true,
      onDevice: !remoteProcessing,
      remoteProcessing,
      hasLinks: !remoteProcessing,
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
      if (decl.kind !== 'action') continue;
      expect(offer.offers(decl.id)).toBe(false);
      expect(offer.excluded).toContainEqual(
        expect.objectContaining({
          id: decl.id,
          precondition: generatedSaveDeclaration(decl.id)
            ? 'generated-save-request'
            : 'finalized-user-request',
          reason: 'request-lacks-target',
        }),
      );
    }
  }

  await withReopenableDatabase(async connection => {
    const { database } = connection;
    await prepareReportDatabase(database);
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
    jest.spyOn(bridge, 'generate').mockImplementation(async request => {
      capturedWire = serializeAppleRequest(request);
      return {
        text: '{"indexes":[0]}',
        finishReason: 'complete',
        toolCalls: [],
      };
    });
    const outcome = await createDailyReportService({
      database,
      askDailyLink: async () => false,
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
    expect(capturedWire?.toolNames).toEqual(ALL_SHARED_READS);
  });
});
