import { NativeModules } from 'react-native';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { applyDefinitionSnapshot } from '../../../healthkit/medications/definitions';
import { medication } from '../../../healthkit/medications/testSupport';
import { passThroughRag } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { t } from '../../../i18n';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const prompt = '기록에 근거해서 어떤 질환 가능성이 있는지 보고서를 작성해 줘';

test.each(['short', 'long', 'analyze', 'rejected', 'unavailable', 'provider'])(
  'medication history and report retention via %s',
  async mode => {
    const long = mode !== 'short';
    const failFinal = mode === 'unavailable' || mode === 'provider';
    const rejected = mode === 'rejected' || mode === 'unavailable';
    jest.clearAllMocks();
    const model = syntheticPossibilityReportWorkflow({ failFinal });
    stockConversationTemplateTransport(
      'apple',
      () => 'possibilities',
      model.workflow,
    );
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    const feature = await createMountedShortcutRoundTrip(
      async database => {
        const repository = createRecordRepository(database);
        const at = '2026-10-02T10:00:00Z';
        if (!(await repository.list('medication_definition')).length) {
          // Real binary keyed-plist envelope for a synthetic concept; no HealthKit account.
          const nativeShape = long
            ? 'YnBsaXN0MDDUAQIDBAUGExZZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEA9OU0tleWVkQXJjaGl2ZXKjBwgNVSRudWxs0gkKCwxWJGNsYXNzV2NvbmNlcHSAAl8QHHN5bnRoZXRpYy1tZWRpY2F0aW9uLWNvbmNlcHTSDg8QEVgkY2xhc3Nlc1okY2xhc3NuYW1lohESXxAZSEtIZWFsdGhDb25jZXB0SWRlbnRpZmllclhOU09iamVjdNEUFVRyb290gAESAAGGoAgRGyQpMkRITlNaYmSDiJGcn7vEx8zOAAAAAAAAAQEAAAAAAAAAFwAAAAAAAAAAAAAAAAAAANM='
            : 'c3ludGhldGljLW1lZGljYXRpb24tY29uY2VwdA==';
          await applyDefinitionSnapshot(
            repository,
            {
              status: 'completed',
              availability: 'available',
              readAuthorization: 'notObservable',
              completeSnapshot: true,
              medications: [
                medication(
                  rejected ? 'A'.repeat(356) : nativeShape,
                  'SyntheticDrug',
                ),
              ],
            },
            () => at,
          );
        }
        if (!(await repository.get('health_observation', reportObservation.id)))
          await repository.put('health_observation', {
            ...reportObservation,
            effectiveAt: at,
            recordedAt: at,
            ingestedAt: at,
          });
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest.mocked(openLocalStorage).mockResolvedValue(repository);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(candidate => candidate === database);
        const data: AiFeatureLocalData = {
          ...localData([]).data,
          ...createLocalEvidenceData(database),
          rag: passThroughRag,
          readHealthContext: createHealthContextReader(database),
          repository: createLocalHealthEvidenceRepository(database),
          openConversationArtifactStorage: async () =>
            createConversationArtifactStorage(database),
        };
        const dependencies = {
          loadLocalData: async () => data,
          externalQueryConsent: { authorize: async () => 'denied' as const },
        };
        return {
          services: createAiFeatureServices(consent, dependencies),
          dependencies,
          consent,
        };
      },
      { archiveOwner: true, overview: true },
    );
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
      begin: async () => true,
      isActive: async () => true,
      end: () => {},
    });
    const prior = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    const checkOutcome = async () => {
      expect(model.sent()).toBe(1);
      const outcomes = (stage: string) =>
        report.mock.calls
          .filter(([, key]) => key === stage)
          .map(([, , outcome]) => outcome);
      expect(outcomes('provider_error')).toEqual(
        failFinal ? ['internal_error'] : [],
      );
      expect(outcomes('workflow').at(-1)).toBe(
        failFinal ? 'unavailable' : 'result',
      );
      for (const stage of [
        'conversation_retention_capture',
        'conversation_save',
      ])
        expect(outcomes(stage)).toEqual(
          failFinal ? [] : ['started', 'completed'],
        );
      const warning = t('ragConversation.conversation.toolActivitySaveFailed');
      if (rejected) expect(await screen.findByText(warning)).toBeVisible();
      else expect(screen.queryByText(warning)).toBeNull();
      const failures = report.mock.calls.filter(
        ([, stage, outcome]) =>
          stage.startsWith('tool_event_write_') && outcome === 'failed',
      );
      expect(failures).toEqual(
        rejected ? [['storage', 'tool_event_write_source_id', 'failed']] : [],
      );
    };
    try {
      await feature.mount();
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
      );
      if (mode === 'analyze' || rejected || failFinal) {
        const button = () => screen.getByTestId('overview-create-possibility');
        await waitFor(() => expect(button()).toBeEnabled());
        await fireEvent.press(button());
      } else {
        await fireEvent.changeText(
          screen.getByTestId('rag-conversation-input'),
          prompt,
        );
        await waitFor(() =>
          expect(
            screen.getByTestId('rag-conversation-send').props.disabled,
          ).toBe(false),
        );
        await act(async () => {
          screen.getByTestId('rag-conversation-send').props.onComposerPress();
        });
      }
      if (failFinal) {
        await waitFor(() => expect(model.finals()).toBeGreaterThan(0));
        await waitFor(() =>
          expect(
            screen.getByTestId('overview-create-possibility'),
          ).toBeEnabled(),
        );
        await checkOutcome();
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          0,
        );
        await feature.reopen();
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          0,
        );
        return;
      }
      await waitFor(async () => {
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        );
      });
      await checkOutcome();
      const assertPersisted = async () => {
        const [completion] = await feature.storage().listCompletionIdentities();
        if (!completion) throw new Error('Expected an exact saved result.');
        const saved = await feature.storage().read(completion.messageId);
        if (!saved) throw new Error('Expected the saved report.');
        const turns = await feature.storage().readToolTurns(saved.sessionId);
        const events = turns
          .flatMap(turn => turn.toolEvents)
          .filter(item => item.toolName === 'local-personal-records');
        if (rejected) {
          expect(events).toHaveLength(0);
          return;
        }
        expect(events).toHaveLength(1);
        const [event] = events;
        expect(event).toMatchObject({ status: 'completed', order: 1 });
        expect(event?.sources).toHaveLength(2);
        const exact = event?.sources.find(
          source =>
            source.evidenceId === 'healthkit-medication:' + source.sourceId,
        );
        expect(exact?.sourceId.length).toBe(long ? 356 : 40);
      };
      await assertPersisted();
      await feature.reopen();
      await assertPersisted();
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
    } finally {
      NativeModules.OrotProviderDiagnostics = prior;
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
