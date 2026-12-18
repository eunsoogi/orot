import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/ownedLocalStorage';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { nativeContextTokenCounter } from '@orot/model-runtime';
import { AppState } from 'react-native';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import * as build from '../../aiFeatures/integration/consultedPossibilityBuild';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { appleContextTokenCounter } from '../../providers/apple/contextTokenCounter';
import { runRagConversationTurn } from '../../ragConversation/service';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  calfNote,
  consultedWireModes,
  consultedWirePhases,
  expectConsultedCapacityOutcome,
  seedConsultedCalfNote,
  seedRichConsultedMeasurements,
} from './testSupport/consultedSparseFactsFixture';
import * as owners from '../../ragConversation/routedPossibilityExperimentOwners';
import {
  consultedPossibilityLocalEvidence,
  consultedPossibilityPhaseDiagnostics,
  consultedPossibilityWireTransport,
} from './testSupport/consultedPossibilityWireTransport';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { consultedPossibilityWireSelection } from './testSupport/consultedPossibilityWireSelection';
import * as saved from './testSupport/expectConsultedSavedResult';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  installProtection,
  now,
  openFixture,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../storage/secureConversationArchiveDatabase', () => ({
  openLocalConversationArchiveDatabase: jest.fn(),
}));

test.each([
  ...consultedWireModes,
  'result-with-prior',
  'cold-native-with-prior',
] as const)(
  'the real Overview CTA keeps the selected read and saved evidence in one scope: %s',
  async scenario => {
    const cold = scenario === 'cold-native-with-prior';
    const hasPrior = cold || scenario === 'result-with-prior';
    const mode = hasPrior ? 'result' : scenario;
    const f = await healthContextFixture(
      undefined,
      ':memory:',
      undefined,
      0,
      mode === 'stock-rich'
        ? seedRichConsultedMeasurements
        : mode === 'result' || mode === 'stock-unbound-facts'
          ? seedConsultedCalfNote
          : undefined,
    );
    const fallback = mode === 'stock-no-observations';
    const legacy = mode !== 'result' && !mode.startsWith('stock-');
    if (legacy)
      jest
        .spyOn(owners, 'optInOverviewOwnedReadPossibility')
        .mockImplementation(owners.optInOverviewConsultedPossibility);
    if (fallback) await f.repository.delete('health_observation', f.inside.id);
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { database, storage, Screen, sessionOptions } = await openFixture(f);
    jest
      .mocked(openLocalConversationArchiveDatabase)
      .mockResolvedValue(database);
    jest.mocked(openLocalStorage).mockResolvedValue(f.repository);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(candidate => candidate === database);
    jest.spyOn(build, 'consultedPossibilityBuildEnabled').mockReturnValue(true);
    const diagnostic = consultedPossibilityPhaseDiagnostics();
    const {
      wires,
      count,
      native,
      sequence,
      retire,
      cancel,
      expectEmptyScout,
      isCurrent,
      withdraw,
    } = consultedPossibilityWireTransport(mode);
    const { model, selectedAi } = consultedPossibilityWireSelection(
      cold,
      isCurrent,
    );
    const constructed = saved.createConsultedWireStore(sessionOptions, model);
    const actionCounts: number[] = [];
    const outcomes: string[] = [];
    const local = consultedPossibilityLocalEvidence(database);
    const saveConversationHistory = jest.fn(
      async () => 'cannot-save-a-shortcut',
    );
    const externalSearch = jest.fn();
    const send = jest.fn(
      createRagConversationService({
        selectedAi,
        consent: { authorize: async () => 'authorized' },
        queryConsent: { authorize: async () => 'denied' },
        externalEvidence: { search: externalSearch },
        loadLocalData: async () => {
          const { data } = localData([]);
          return {
            ...data,
            ...local,
            saveConversationHistory,
            openConversationArtifactStorage: async () => storage,
            repository: {
              ...data.repository,
              readRecord: f.repository.get.bind(f.repository),
            },
          };
        },
        registry: f.registry,
        ragRunner: async (options, invocation) => {
          expect(nativeContextTokenCounter(options.workflow.provider)).toBe(
            appleContextTokenCounter,
          );
          expect(options.workflow.execution.budget).toMatchObject({
            contextProfile: 'analysis_8k',
            ...native,
          });
          actionCounts.push(options.workflow.actions?.length ?? 0);
          const outcome = await runRagConversationTurn(options, {
            ...invocation,
            onProgress(event) {
              if (
                mode === 'stock-retired-before-read' &&
                event.type === 'evidence_search' &&
                event.status === 'started'
              )
                withdraw();
              invocation?.onProgress?.(event);
            },
            onToolEvent(event) {
              if (fallback && event.toolName !== 'local-health-context')
                sequence.push(event.toolName);
              if (
                event.toolName === 'local-health-context' &&
                event.status === 'completed'
              ) {
                sequence.push('read');
                if (mode === 'stock-retired-after-read') withdraw();
              }
              invocation?.onToolEvent?.(event);
            },
          });
          outcomes.push(
            outcome.status === 'failure' ? outcome.kind : outcome.status,
          );
          return outcome;
        },
      }),
    );
    let unmount: (() => Promise<void>) | undefined;
    try {
      await constructed.attachExisting('selected', 0, now);
      const prior = hasPrior
        ? await saved.seedConsultedPriorDialogue(constructed, storage, model)
        : undefined;
      ({ unmount } = await render(<Screen store={constructed} send={send} />));
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      await waitFor(() => expect(outcomes).toHaveLength(1));
      if (cold) expect(selectedAi).toHaveBeenCalledTimes(2);
      const phases: readonly string[] = consultedWirePhases[mode];
      expect(sequence).toEqual(phases);
      diagnostic.expectStages(phases);
      expect(actionCounts).toEqual([0]);
      if (fallback) expectEmptyScout(outcomes);
      expect(externalSearch).not.toHaveBeenCalled();
      await expectConsultedCapacityOutcome(mode, send.mock.results[0]?.value);
      expect(retire).toHaveBeenCalledTimes(phases.includes('retire') ? 1 : 0);
      expect(cancel).toHaveBeenCalledTimes(
        mode === 'unsolicited-period' ? 1 : 0,
      );
      if (mode === 'stock-retired-before-read')
        expect(local.resolveHealthContextWindow).not.toHaveBeenCalled();
      if (!['result', 'legacy-result', 'stock-rich'].includes(mode)) {
        if (!legacy)
          expect(wires).toHaveLength(
            phases.filter(phase => ['scout', 'write', 'repair'].includes(phase))
              .length,
          );
        expect(outcomes).not.toEqual(['answer']);
        await waitFor(async () =>
          expect(await storage.listCompletionIdentities()).toHaveLength(0),
        );
        expect(screen.queryByText(answer.observations)).toBeNull();
        return;
      }
      expect(outcomes).toEqual(['answer']);
      expect(local.resolveHealthContextWindow).toHaveBeenCalledTimes(1);
      expect(wires.map(wire => wire.toolNames)).toEqual(
        legacy ? [[], ['local-health-context'], []] : [[]],
      );
      if (!prior) expect(count).toHaveBeenCalled();
      const wire = wires.at(-1)!;
      expect(wire.analysisContextWindow).toBe(8192);
      expect(wire.mode).toBe('structured');
      if (legacy) expect(wire.instructions).toContain('Do not diagnose');
      expect(JSON.stringify(wire)).not.toMatch(
        /citations|evidenceIds|searchedSourceIds/iu,
      );
      expect(wire.prompt).toContain('72');
      expect(wire.prompt).not.toContain(f.item.evidenceId);
      if (prior) expect(wire.prompt).not.toContain(prior.question);
      expect(saveConversationHistory).not.toHaveBeenCalled();
      await screen.findByText(
        mode === 'result' ? calfNote : answer.observations,
        { exact: false },
      );
      await saved.expectConsultedSavedResult(
        database,
        storage,
        model,
        legacy,
        mode === 'result',
        prior,
      );
    } finally {
      await unmount?.();
      constructed.dispose();
      diagnostic.restore();
      jest.restoreAllMocks();
      AppState.currentState = previous;
      f.close();
    }
  },
);
