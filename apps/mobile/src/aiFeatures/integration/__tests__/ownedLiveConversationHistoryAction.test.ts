import {
  bindOwnedLiveFinalizedRequest,
  runOwnedLiveGraphTool,
} from '@orot/agent-runtime';
import { ragConversationTask } from '../../../ragConversation/task';
import { executionOptions } from '../featureServiceExecution';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { conversationHistoryActionFixture as fixture } from '../testSupport/conversationHistoryActionFixture';
import { owner as liveOwner } from '../testSupport/ownedLiveRuntimeToolParityFixture';

const owner = {
  ...liveOwner,
  socketEpoch: 'socket',
  inputId: 'confirmed-input',
};

test.each([
  'current',
  'replaced-call',
  'replaced-socket',
  'replaced-response',
  'replaced-input',
] as const)(
  'finalized Live input is issued only for the captured active request: %s',
  mode => {
    const request = '  이 문장을 기록해 주세요.  ';
    const active = { ...owner };
    const controller = new AbortController();

    // The app captures the owner when it confirms the input, before dispatch.
    const submission = {
      kind: 'confirmed-user-request' as const,
      owner,
      request,
      signal: controller.signal,
      activeRequest: () => active,
    };
    if (mode === 'replaced-call') active.callId = 'replacement-call';
    if (mode === 'replaced-socket') active.socketEpoch = 'replacement-socket';
    if (mode === 'replaced-response')
      active.responseId = 'replacement-response';
    if (mode === 'replaced-input') active.inputId = 'replacement-input';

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
  'wrong-saved-source',
  'cancelled-during-save',
  'replaced-during-save',
  'uncertain-save',
  'caption',
  'matching-transcript-delta',
  'unissued',
  'model-substitution',
  'different-turn',
  'different-execution-socket',
  'different-execution-input',
  'replaced-before-issuance',
  'denied',
  'replaced-during-approval',
  'cancelled-during-approval',
  'cancelled-before-approval',
  'socket-replaced-before-approval',
  'cancelled-after-approval',
  'socket-replaced-after-approval',
  'replayed-input-on-new-response',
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
    let active: typeof owner | undefined = owner;
    const action = f.action!;
    const execute = jest.fn(action.execute);
    // A dispatched write can outlive its call. Never retry it to find out
    // whether it committed, or hand a different record back to the graph.
    if (mode === 'wrong-saved-source') f.entry.sourceEntryId = 'other';
    f.saveConversationHistory.mockImplementation(async () => {
      if (mode === 'cancelled-during-save') controller.abort();
      if (mode === 'replaced-during-save') active = undefined;
      if (mode === 'uncertain-save') throw new Error('Lost acknowledgement');
      return 'saved';
    });
    f.confirmHistorySave.mockImplementation(async () => {
      if (mode === 'replaced-during-approval')
        active = { ...owner, responseId: 'replacement' };
      if (mode === 'cancelled-during-approval') controller.abort();
      return mode !== 'denied';
    });
    const kind =
      (
        {
          caption: 'partial-caption',
          'matching-transcript-delta': 'session.input_transcript.delta',
        } as Partial<Record<typeof mode, string>>
      )[mode] ?? 'confirmed-user-request';
    if (mode === 'replaced-before-issuance') {
      active = { ...owner, responseId: 'replacement' };
    }
    const submission = Object.freeze({
      kind: kind as 'confirmed-user-request',
      owner,
      request: question,
    });
    const issue = () =>
      bindOwnedLiveFinalizedRequest({
        ...submission,
        signal: controller.signal,
        activeRequest: () => active,
      });
    const receipt = issue();
    // Even with the same text and owner IDs, a caption cannot attest app confirmation.
    if (mode === 'matching-transcript-delta') expect(receipt).toBeUndefined();
    const beforeApproval = [
      'cancelled-before-approval',
      'socket-replaced-before-approval',
      'replayed-input-on-new-response',
    ].includes(mode);
    if (beforeApproval) {
      expect(receipt?.current()).toBe(true);
      if (mode === 'cancelled-before-approval') controller.abort();
      if (mode === 'socket-replaced-before-approval')
        active = { ...owner, socketEpoch: 'replacement' };
      if (mode === 'replayed-input-on-new-response')
        active = { ...owner, responseId: 'replacement', inputId: 'new-input' };
      expect(issue()).toBeUndefined();
    }
    if (mode === 'replaced-before-issuance') expect(receipt).toBeUndefined();
    const utterance =
      mode === 'unissued'
        ? { ...receipt! }
        : (receipt ?? { kind: 'context-free' as const, current: () => true });
    const activeOwner =
      mode === 'different-turn'
        ? { ...owner, responseId: 'replacement' }
        : (active ?? owner);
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
    const beforeLocalAction = jest.fn(async () => {
      if (mode === 'cancelled-after-approval') controller.abort();
      if (mode === 'socket-replaced-after-approval')
        active = { ...owner, socketEpoch: 'replacement' };
    });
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
        actions: [{ ...action, execute }],
        beforeLocalAction,
      },
      owner: activeOwner,
      signal: controller.signal,
      utterance,
      current: () => true,
      nativeChallengeCurrent: () => true,
      select,
    };
    const mismatchedField =
      mode === 'different-execution-socket'
        ? 'socketEpoch'
        : mode === 'different-execution-input'
          ? 'inputId'
          : undefined;
    if (mismatchedField) {
      expect(receipt?.current()).toBe(true);
      expect(
        await runOwnedLiveGraphTool({
          ...options,
          owner: { ...owner, [mismatchedField]: 'replacement' },
        }),
      ).toBeUndefined();
      expect(select).not.toHaveBeenCalled();
      expect(f.confirmHistorySave).not.toHaveBeenCalled();
      expect(f.saveConversationHistory).not.toHaveBeenCalled();
    }
    const result = await runOwnedLiveGraphTool(options);
    if (mode === 'matching-transcript-delta') {
      expect(select).not.toHaveBeenCalled();
      expect(beforeLocalAction).not.toHaveBeenCalled();
    }
    if (mode.endsWith('-after-approval'))
      expect(beforeLocalAction).toHaveBeenCalledTimes(1);
    if (beforeApproval || mode === 'replaced-before-issuance')
      expect(select).not.toHaveBeenCalled();
    const saved = mode === 'confirmed' || mismatchedField !== undefined;
    const dispatched =
      saved || mode === 'wrong-saved-source' || mode.endsWith('-save');
    const eligible =
      dispatched ||
      mode === 'denied' ||
      mode.endsWith('-during-approval') ||
      mode.endsWith('-after-approval');
    expect(f.confirmHistorySave).toHaveBeenCalledTimes(eligible ? 1 : 0);
    if (eligible)
      expect(f.confirmHistorySave).toHaveBeenCalledWith(
        question,
        expect.anything(),
      );
    expect(execute).toHaveBeenCalledTimes(dispatched ? 1 : 0);
    if (saved) expect(result).toEqual({ status: 'local_action', call });
    else expect(result).toBeUndefined();
    if (eligible) {
      expect(await runOwnedLiveGraphTool(options)).toBeUndefined();
      expect(f.confirmHistorySave).toHaveBeenCalledTimes(1);
    }
    if (mode === 'cancelled-during-save')
      expect(f.getEvidence).not.toHaveBeenCalled();
    expect(f.saveConversationHistory).toHaveBeenCalledTimes(dispatched ? 1 : 0);
    expect(generate).not.toHaveBeenCalled();
  },
);
