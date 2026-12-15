import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { bindOwnedLiveFinalizedRequest } from '@orot/agent-runtime';
import { executionOptions } from '../../aiFeatures/integration/featureServiceExecution';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { owner as liveOwner } from '../../aiFeatures/integration/testSupport/ownedLiveRuntimeToolParityFixture';
import { modelSettingsKo } from '../../i18n/modelSettings';
import { ragConversationTask } from '../../ragConversation/task';
import { liveModel } from '../../voiceSettings/liveVoicePreferences';
import { useLiveActionConfirmation } from '../LiveActionConfirmation';
import {
  liveCommonConversationRun,
  type LiveCommonConversationPort,
} from '../liveCommonConversationRun';
import { RealtimeVoiceSurface } from '../RealtimeVoiceSurface';
import { liveHistoryTurnFixture } from '../testSupport/liveHistoryTurnFixture';
import { initialVoiceState } from '../voiceTurn';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

type Accept = Parameters<LiveCommonConversationPort['subscribe']>[1];

test.each(['inactive', 'background', 'escape', 'reattach'] as const)(
  'in-call confirmation parks on app leave and cancels on escape or call replacement (%s)',
  async mode => {
    const initialPhase = AppState.currentState;
    AppState.currentState = 'active';
    const listeners = new Set<(state: AppStateStatus) => void>();
    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      });
    const f = await liveHistoryTurnFixture();
    const { selected, consent } = publicEvidenceFixture();
    const selection = {
      ...selected,
      provider: {
        ...selected.provider,
        generate: jest.fn(),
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
    let accept!: Accept;
    const prepareSettlement = jest.fn();
    const port: LiveCommonConversationPort = {
      commonToolsPolicy: 'common-tools-v5',
      current: () => true,
      protectedDataAvailable: async () => true,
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
    const turn: Parameters<Accept>[0] = {
      owner,
      utterance,
      select: jest.fn(async () => ({ owner, calls: [call] })),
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
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      view = await render(<Surface />);
      run.attach(owner.callId);
      await act(async () => {
        accept(turn);
      });
      await screen.findByText(f.source);
      // Confirmation header and controls stay reachable while mute/end remain on the call surface.
      expect(screen.getByRole('header')).toBeTruthy();
      expect(screen.getByTestId('voice-call-mute')).toBeTruthy();
      expect(screen.getByTestId('voice-call-end')).toBeTruthy();
      const staleFinish = finish;
      if (mode === 'inactive' || mode === 'background') {
        await act(async () => {
          AppState.currentState = mode;
          for (const listener of [...listeners]) listener(mode);
        });
        const shown = screen.getByText(f.source);
        expect(shown).toBeVisible();
        await act(async () => {
          staleFinish(true);
          AppState.currentState = 'active';
          for (const listener of [...listeners]) listener('active');
        });
        await act(async () => staleFinish(true));
        expect(screen.getByText(f.source)).toBe(shown);
        expect(f.saveConversationHistory).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('voice-action-cancel'));
      } else if (mode === 'escape') {
        await act(async () => {
          fireEvent(screen.getByRole('header'), 'accessibilityEscape');
        });
      } else {
        await act(async () => {
          run.attach('replacement-call');
        });
      }
      await act(async () => {
        staleFinish(true);
      });
      await waitFor(() => expect(screen.queryByText(f.source)).toBeNull());
      expect(screen.getByTestId('voice-call-status')).toBeTruthy();
      expect(f.saveConversationHistory).not.toHaveBeenCalled();
      expect(await f.data.manualHistory.list()).toEqual([]);
      expect(prepareSettlement).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        run?.retire();
      });
      await view?.unmount();
      f.close();
      appStateSpy.mockRestore();
      AppState.currentState = initialPhase;
    }
  },
);

test('Live tools transmission copy stays receipt-only without the deprecated write-return sentence', () => {
  const copy =
    modelSettingsKo['modelSettings.liveConversationToolsTransmission'];
  expect(copy).toContain(
    '기록의 저장, 수정, 삭제는 별도 행동 승인 없이 실행하지 않습니다.',
  );
  expect(copy).not.toContain(
    '이 통화에서 방금 저장한 기록은 확인을 위해 다시 전송할 수 있습니다.',
  );
});
