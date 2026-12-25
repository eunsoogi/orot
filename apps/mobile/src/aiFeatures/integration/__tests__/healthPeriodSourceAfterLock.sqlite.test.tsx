import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { captureDisplayTransitions } from '../../../../test-support/displayTransitions';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { bindLocalProtectedDataGeneration } from '../../../encounterReview/localEncounterProtection';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { observation } from '../../../healthEvidence/testSupport/typedHeartRateObservation';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { departingApp } from '../../../ragConversation/testSupport/departingApp';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { localData } from '../testSupport/featureServiceFixtures';
import { selectedFileTurn } from '../testSupport/selectedFileTurnFixture';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';

const installExecution = mockNativeModulePerTest('ConversationExecutionModule');
afterEach(() => jest.restoreAllMocks());

const dates = {
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-02T00:00:00.000Z',
  timeZone: 'UTC',
};
const answer = 'Synthetic grounded answer.';

test.each(fileTurnModels)(
  'the source of a health record period opens on the same text after every lock: %s',
  model =>
    withMigratedDatabase(async ({ database }) => {
      const display = captureDisplayTransitions();
      const device = departingApp(display.move);
      installExecution({
        protectedDataAvailable: device.execution.protectedDataAvailable,
        encounterProtectedDataGeneration:
          device.encounterProtectedDataGeneration,
        addListener() {},
        removeListeners() {},
      });
      try {
        const records = createRecordRepository(database);
        await records.put('health_observation', {
          ...observation('synthetic-measurement', 'body_mass', 70.25),
          value: { kind: 'quantity', amount: 70.25, unit: 'kg' },
        });
        // The check for deleted records reads this database too.
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest
          .mocked(openLocalStorage)
          .mockResolvedValue({ records, close() {} } as never);
        const data = {
          ...localData([]).data,
          ...createLocalEvidenceData(database),
          repository: createLocalHealthEvidenceRepository(database),
        };
        const strict = model === 'cloud taking documents';
        const turn = selectedFileTurn(model, data, {
          reply: index =>
            index === 0
              ? {
                  id: 'call-1',
                  name: 'local-health-context',
                  arguments: {
                    topics: ['measurements'],
                    // This provider declares the period in its own strict form.
                    ...(strict
                      ? { period: { mode: 'dates', fixedDates: dates } }
                      : { window: dates }),
                  },
                }
              : JSON.stringify({
                  type: 'result',
                  value: {
                    answerKind: 'grounded',
                    answer,
                    ...(strict ? { a2uiFrames: [] } : {}),
                  },
                  citations: ['e1'],
                }),
        });
        turn.store.dispose();
        jest.mocked(bindLocalProtectedDataGeneration).mockRestore();
        const registry = new LocalEvidenceReferenceRegistry();
        const send = createRagConversationService({
          consent: { authorize: async () => 'authorized' },
          queryConsent: { authorize: async () => 'denied' },
          externalEvidence: { search: jest.fn() },
          registry,
          ragRunner: runRagConversationTurn,
          loadLocalData: async () => data,
          selectedAi: async () => turn.selected,
        });
        const outcome = await send(
          'What was measured on that day?',
          [],
          new AbortController().signal,
          { inputOrigin: 'composer', suppressContextualOpening: true },
        );
        if (outcome.status !== 'answer')
          throw new Error(
            'The question was not answered: ' + JSON.stringify(outcome),
          );
        const [reference] = outcome.citations;
        expect(registry.resolve(reference!)?.locator).toMatchObject({
          kind: 'health_context_period',
        });

        // A live citation opens through the registry of its answer.
        const readSource = (item: EvidenceReference, signal: AbortSignal) =>
          registry.readSource(item, signal, 'saved-source');
        const open = async () => {
          const view = await render(
            <EvidenceSourceDetailScreen
              reference={reference!}
              onBack={() => {}}
              readSource={readSource}
            />,
          );
          await fireEvent.press(
            await screen.findByTestId('ai-feature-source-section-1'),
          );
          expect(screen.getAllByText(/70[.]25/)).not.toHaveLength(0);
          return view;
        };
        const tree = () => JSON.stringify(screen.toJSON(), null, 1);
        const lock = () =>
          act(async () => {
            device.leave('inactive');
            device.leave();
            device.lock();
            display.lock();
          });
        const unlock = () =>
          act(async () => {
            device.unlock();
            display.unlock();
            device.open();
          });

        let view = await open();
        const opened = tree();
        for (let locks = 0; locks < 2; locks++) {
          await lock();
          expect(tree()).toBe(opened);
          await unlock();
          expect(tree()).toBe(opened);
          await view.unmount();
          view = await open();
          expect(tree()).toBe(opened);
        }
        await view.unmount();
      } finally {
        display.restore();
      }
    }),
);
