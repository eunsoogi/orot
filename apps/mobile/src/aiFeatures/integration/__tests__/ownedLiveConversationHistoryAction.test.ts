import {
  bindOwnedLiveFinalizedRequest,
  runOwnedLiveGraphTool,
} from '@orot/agent-runtime';
import { ragConversationTask } from '../../../ragConversation/task';
import { executionOptions } from '../featureServiceExecution';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { conversationHistoryActionFixture as fixture } from '../testSupport/conversationHistoryActionFixture';

test.each(['current', 'replaced-call', 'replaced-socket'] as const)(
  'finalized Live input is issued only for the captured call and socket: %s',
  mode => {
    const owner = {
      callId: 'call',
      sessionId: 'live',
      delegationId: 'round',
      responseId: 'response',
    };
    const request = '  이 문장을 기록해 주세요.  ';
    const socket = Symbol('socket generation');
    let activeCall = owner.callId;
    let activeSocket = socket;
    const controller = new AbortController();

    // The app captures the owner when it confirms the input, before dispatch.
    const submission = {
      kind: 'confirmed-user-request' as const,
      owner,
      request,
      signal: controller.signal,
      current: () => activeCall === owner.callId && activeSocket === socket,
    };
    if (mode === 'replaced-call') activeCall = 'replacement-call';
    if (mode === 'replaced-socket') activeSocket = Symbol('replacement socket');

    const receipt = bindOwnedLiveFinalizedRequest(submission);
    if (mode === 'current') {
      expect(receipt).toMatchObject({ kind: 'app-finalized', owner, request });
      expect(receipt?.current()).toBe(true);
    } else {
      expect(receipt).toBeUndefined();
    }
  },
);

test.each([
  'confirmed',
  'caption',
  'unissued',
  'model-substitution',
  'different-turn',
  'denied',
  'replaced-during-approval',
  'cancelled-during-approval',
] as const)(
  'the existing history action requires the exact app-confirmed Live request: %s',
  async mode => {
    const question = '몇 년 전 수술을 받았던 것 같아요.';
    const f = fixture(question, []);
    const { selected, consent } = publicEvidenceFixture();
    const generate = jest.fn();
    const provider = {
      ...selected.provider,
      generate,
      capabilities: { ...selected.provider.capabilities, toolCalling: true },
    };
    const controller = new AbortController();
    const owner = {
      callId: 'call',
      sessionId: 'live',
      delegationId: 'round',
      responseId: 'response',
    };
    let current = true;
    const action = f.action!;
    f.confirmHistorySave.mockImplementation(async () => {
      if (mode === 'replaced-during-approval') current = false;
      if (mode === 'cancelled-during-approval') controller.abort();
      return mode !== 'denied';
    });
    const kind =
      mode === 'caption'
        ? ('partial-caption' as 'confirmed-user-request')
        : 'confirmed-user-request';
    const receipt = bindOwnedLiveFinalizedRequest({
      kind,
      owner,
      request: question,
      signal: controller.signal,
      current: () => current,
    });
    const utterance =
      mode === 'unissued'
        ? { ...receipt! }
        : (receipt ?? { kind: 'context-free' as const, current: () => true });
    const activeOwner =
      mode === 'different-turn'
        ? { ...owner, responseId: 'replacement' }
        : owner;
    const call = {
      ...activeOwner,
      challengeId: 'challenge',
      toolCallId: 'function',
      name: action.id,
      args: JSON.stringify({
        userMessage:
          mode === 'model-substitution'
            ? 'Unconfirmed generated text'
            : question,
      }),
    };
    const select = jest.fn(async () => ({ owner: activeOwner, calls: [call] }));
    const options = {
      workflow: {
        ...executionOptions({
          selected: { ...selected, provider },
          operationRunId: 'run',
          consent,
          registry: f.registry,
          tools: [],
          consentPurpose: 'record_conversation',
        }),
        task: ragConversationTask,
        request: question,
        initialEvidence: { items: [], coverage: [], conflicts: [] },
        actions: [action],
      },
      owner: activeOwner,
      signal: controller.signal,
      utterance,
      current: () => true,
      nativeChallengeCurrent: () => true,
      select,
    };
    const result = await runOwnedLiveGraphTool(options);
    const eligible = [
      'confirmed',
      'denied',
      'replaced-during-approval',
      'cancelled-during-approval',
    ].includes(mode);
    expect(f.confirmHistorySave).toHaveBeenCalledTimes(eligible ? 1 : 0);
    if (eligible)
      expect(f.confirmHistorySave).toHaveBeenCalledWith(
        question,
        expect.anything(),
      );
    expect(f.saveConversationHistory).toHaveBeenCalledTimes(
      mode === 'confirmed' ? 1 : 0,
    );
    if (mode === 'confirmed')
      expect(result).toEqual({ status: 'local_action', call });
    else expect(result).toBeUndefined();
    if (eligible) {
      expect(await runOwnedLiveGraphTool(options)).toBeUndefined();
      expect(f.confirmHistorySave).toHaveBeenCalledTimes(1);
    }
    expect(generate).not.toHaveBeenCalled();
  },
);
