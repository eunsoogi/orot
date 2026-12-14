import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { bindOwnedLiveFinalizedRequest } from '@orot/agent-runtime';
import { executionOptions } from '../../aiFeatures/integration/featureServiceExecution';
import { liveHistoryTurnFixture } from '../testSupport/liveHistoryTurnFixture';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { owner as liveOwner } from '../../aiFeatures/integration/testSupport/ownedLiveRuntimeToolParityFixture';
import { ragConversationTask } from '../../ragConversation/task';
import { liveModel } from '../../voiceSettings/liveVoicePreferences';
import { initialVoiceState } from '../voiceTurn';
import {
  liveCommonConversationRun,
  type LiveCommonConversationPort,
} from '../liveCommonConversationRun';
import { RealtimeVoiceSurface } from '../RealtimeVoiceSurface';
import { useLiveActionConfirmation } from '../LiveActionConfirmation';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

type Accept = Parameters<LiveCommonConversationPort['subscribe']>[1];

// In-memory storage and synthetic socket callbacks. Use the stock Conversation builder,
// graph, approval buttons and one-shot Live settlement.
test.each([
  'save',
  'deny',
  'lock',
  'end',
  'mute',
  'stale',
  'unissued',
  'context-free',
  'mismatched',
] as const)(
  'a finalized Live request keeps the save local until a current decision (%s)',
  async mode => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const f = await liveHistoryTurnFixture();
    const { selected, consent } = publicEvidenceFixture();
    const generate = jest.fn();
    const selection = {
      ...selected,
      provider: {
        ...selected.provider,
        generate,
        capabilities: { ...selected.provider.capabilities, toolCalling: true },
      },
    };
    const owner = { ...liveOwner, socketEpoch: 'socket', inputId: 'input' };
    const source = new AbortController();
    const utterance = bindOwnedLiveFinalizedRequest({
      kind: 'confirmed-user-request',
      owner,
      request: f.source,
      signal: source.signal,
      activeRequest: () => owner,
    })!;
    const baseExecution = executionOptions({
      registry: f.registry,
      selected: selection,
      consent,
      tools: [],
      operationRunId: owner.responseId,
      consentPurpose: 'record_conversation',
    });
    let available = true;
    let accept!: Accept;
    const settle = jest.fn(async () => true);
    const prepareSettlement = jest.fn(async () => ({
      remoteCurrent: () => true,
      settle,
    }));
    const port: LiveCommonConversationPort = {
      commonToolsPolicy: 'common-tools-v5',
      current: () => true,
      protectedDataAvailable: async () => available,
      subscribe(_id, start) {
        accept = start;
        return () => {};
      },
      prepareSettlement,
    };
    let run!: ReturnType<typeof liveCommonConversationRun>;
    let finish!: (approved: boolean) => void;
    function Surface() {
      const { decision, confirm } = useLiveActionConfirmation();
      if (decision) finish = decision.finish;
      run ??= liveCommonConversationRun(
        () => port,
        () => true,
        confirm,
      );
      return (
        <RealtimeVoiceSurface
          visible
          state={{ ...initialVoiceState, phase: 'listening' }}
          status="듣고 있어요"
          model={liveModel}
          transcripts={[]}
          disabled={false}
          statusExternallyRendered={false}
          start={jest.fn()}
          stop={run.retire}
          mute={run.cancelCurrent}
          resume={jest.fn()}
          onDismiss={run.retire}
          decision={decision}
        />
      );
    }
    const call = {
      ...owner,
      toolCallId: 'tool',
      challengeId: 'challenge',
      name: 'save-past-health-history',
      args: JSON.stringify({ userMessage: f.source }),
    };
    const select = jest.fn(async () => ({ owner, calls: [call] }));
    const turn: Parameters<Accept>[0] = {
      owner: mode === 'mismatched' ? { ...owner, inputId: 'other' } : owner,
      utterance:
        mode === 'context-free'
          ? { kind: 'context-free', current: () => true }
          : mode === 'unissued'
            ? { ...utterance }
            : utterance,
      select,
      nativeChallengeCurrent: () => true,
      mutation: {
        baseExecution,
        data: f.data,
        registry: f.registry,
        selected: selection,
        observer: f.observer,
        history: {
          messages: [],
          reports: [],
          references: [],
          sources: [],
          priorTurns: [],
          omitted: false,
          excludedQuestions: [],
        },
      },
      workflow: {
        ...baseExecution,
        task: ragConversationTask,
        request: f.source,
        initialEvidence: { items: [], coverage: [], conflicts: [] },
      },
    };
    try {
      await render(<Surface />);
      run.attach(owner.callId);
      if (mode === 'save') {
        await act(async () => {
          accept(f.readBeforeSave(turn));
        });
        await waitFor(() => expect(settle).toHaveBeenCalledTimes(1));
        expect(f.read).toHaveBeenCalled();
        expect(prepareSettlement).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            status: 'evidence_references',
            call: expect.objectContaining({
              toolCallId: 'measurement',
              callId: owner.callId,
              responseId: owner.responseId,
            }),
          }),
          expect.anything(),
        );
      }
      await act(async () => {
        accept(turn);
      });
      if (
        mode === 'unissued' ||
        mode === 'context-free' ||
        mode === 'mismatched'
      ) {
        expect(screen.queryByText(f.source)).toBeNull();
        expect(select).not.toHaveBeenCalled();
        expect(f.saveConversationHistory).not.toHaveBeenCalled();
        expect(prepareSettlement).not.toHaveBeenCalled();
        return;
      }
      await screen.findByText(f.source);
      expect(screen.getByTestId('voice-call-end')).toBeTruthy();
      expect(screen.getByTestId('voice-call-mute')).toBeTruthy();
      expect(f.saveConversationHistory).not.toHaveBeenCalled();
      const previousDecision = finish;
      if (mode === 'lock') available = false;
      if (mode === 'stale') source.abort();
      const id =
        mode === 'end' || mode === 'mute'
          ? 'voice-call-' + mode
          : mode === 'deny'
            ? 'voice-action-cancel'
            : 'voice-action-save';
      await fireEvent.press(screen.getByTestId(id));
      await act(async () => {
        previousDecision(true);
        accept(turn);
      });
      expect(screen.queryByText(f.source)).toBeNull();
      if (mode === 'save') {
        await waitFor(() => expect(settle).toHaveBeenCalledTimes(2));
        expect(await f.data.manualHistory.list()).toMatchObject([
          { details: f.source },
        ]);
        expect(JSON.stringify(prepareSettlement.mock.calls)).not.toContain(
          f.source,
        );
        expect(prepareSettlement).toHaveBeenNthCalledWith(
          2,
          {
            status: 'local_action',
            call: expect.not.objectContaining({ args: expect.anything() }),
          },
          expect.anything(),
        );
      } else {
        expect(prepareSettlement).not.toHaveBeenCalled();
      }
      expect(f.saveConversationHistory).toHaveBeenCalledTimes(
        mode === 'save' ? 1 : 0,
      );
      expect(select).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
    } finally {
      run?.retire();
      f.close();
      AppState.currentState = phase;
    }
  },
);
