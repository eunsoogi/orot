import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import {
  recapInput,
  wireOutput,
} from '../../../../../packages/agent-runtime/__tests__/recap-fixtures';
import { readySelection } from '../../aiFeatures/integration/selectedAiProviderResolution';
import {
  appleFoundationModelsNativeBridge,
  appleRecapNativeBridge,
} from '../../providers/apple/nativeBridge';
import { serializeAppleRecapRequest } from '../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { selectedOption } from '../../agent/visitQuestions/testSupport/workflowFixtures';
import { createRecapCompletion } from '../recapCompletion';

afterEach(() => jest.restoreAllMocks());

test.each([
  'references',
  'wrong-reference',
  'copied-id',
  'remote',
  'denied',
  'stale',
  'unsupported',
  'unavailable',
  'wrong-model',
  'refused',
  'cancelled',
] as const)(
  'recap uses exactly the selected chat model and current source (%s)',
  async mode => {
    const input = recapInput();
    const controller = new AbortController();
    const local = createAppleSelectionOption('available');
    const scoped = mode === 'references' || mode === 'wrong-reference';
    const dispatchedRemote = mode === 'remote' || mode === 'refused';
    const remote = new InMemoryFakeLanguageModelProvider({
      id: mode === 'copied-id' ? local.provider.id : 'synthetic-recap-text',
      capabilities: {
        streaming: false,
        structuredOutput: true,
        toolCalling: true,
      },
      ...(mode === 'refused' && {
        error: {
          code: 'safety_refusal' as const,
          message: 'refused',
          retryable: false,
        },
      }),
      response: {
        text: JSON.stringify(wireOutput(input)),
        finishReason: 'complete',
        toolCalls: [],
      },
    });
    const remoteSend = jest.spyOn(remote, 'generate');
    const option = scoped
      ? local
      : mode === 'copied-id'
        ? { ...local, provider: remote }
        : selectedOption(remote).option;
    const { provider, modelId } = option;
    const selected = readySelection({ providerId: provider.id, modelId }, [
      option,
    ]);
    if (selected.status !== 'ready')
      throw new Error('Expected a ready selection.');
    if (mode === 'unsupported')
      Object.assign(provider.capabilities, { inputTypes: ['audio'] });
    const model = jest.spyOn(BaseChatModel.prototype, 'invoke');
    const selectedSend = jest.spyOn(local.provider, 'generate');
    jest
      .spyOn(appleFoundationModelsNativeBridge, 'getAvailability')
      .mockResolvedValue({ status: 'available' });
    const stream = jest.spyOn(appleFoundationModelsNativeBridge, 'stream');
    const transform = jest
      .spyOn(appleRecapNativeBridge, 'generate')
      .mockImplementation(async request => {
        expect(serializeAppleRecapRequest(request).profile).toBe(
          'recap-transformation',
        );
        expect(request.tools).toBeUndefined();
        expect(request.responseFormat).toBeUndefined();
        const text = request.messages[1]!;
        if (text.role !== 'user' || typeof text.content !== 'string')
          throw new Error('Missing user message');
        expect(text.content).not.toContain(input.recordingSourceId);
        const { requestRef } = JSON.parse(text.content);
        return {
          text: JSON.stringify({
            requestRef: mode === 'wrong-reference' ? 'other' : requestRef,
            items: [
              {
                kind: 'question',
                preparedQuestionRef: 'q0',
                status: 'not_found',
                speechRefs: [],
              },
            ],
          }),
          toolCalls: [],
          finishReason: 'complete',
        };
      });
    const authorize = jest.fn(async () => {
      if (mode === 'cancelled') controller.abort();
      return mode === 'denied'
        ? ('renewal_required' as const)
        : ('authorized' as const);
    });
    const onOutcome = jest.fn();
    const completion = createRecapCompletion({
      loadInput: async () => input,
      loadCurrent: async () => (mode === 'stale' ? null : input),
      resolveSelected: async () => {
        if (mode === 'wrong-model')
          return { ...selected, modelId: 'different-model' };
        if (mode === 'unavailable')
          return {
            ...selected,
            option: {
              ...option,
              availability: { status: 'unavailable', message: 'offline' },
            },
          };
        return selected;
      },
      consent: { authorize },
      onOutcome,
    });
    const result = await completion(
      input.recordingSourceId,
      input.segments,
      controller.signal,
    );
    expect(onOutcome).toHaveBeenCalledWith(result, controller.signal);
    expect(onOutcome).toHaveBeenCalledTimes(1);
    expect(model).toHaveBeenCalledTimes(scoped || dispatchedRemote ? 1 : 0);
    expect(selectedSend).toHaveBeenCalledTimes(scoped ? 1 : 0);
    expect(transform).toHaveBeenCalledTimes(scoped ? 1 : 0);
    expect(stream).not.toHaveBeenCalled();
    expect(remoteSend).toHaveBeenCalledTimes(dispatchedRemote ? 1 : 0);
    if (scoped) {
      expect(authorize).not.toHaveBeenCalled();
      expect(model.mock.invocationCallOrder[0]).toBeLessThan(
        selectedSend.mock.invocationCallOrder[0]!,
      );
    }
    if (
      mode === 'unavailable' ||
      mode === 'wrong-model' ||
      mode === 'unsupported'
    )
      expect(authorize).not.toHaveBeenCalled();
    if (dispatchedRemote) {
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: provider.id,
          modelId,
          recipient: selected.recipient,
          consentScope: expect.objectContaining({ purpose: 'visit_recap' }),
          payload: remoteSend.mock.calls[0]![0],
        }),
      );
      expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(
        remoteSend.mock.invocationCallOrder[0]!,
      );
    }
    if (mode === 'remote' || mode === 'references')
      expect(result).toMatchObject({
        status: 'result',
        value: {
          providerId: provider.id,
          modelId,
          binding: input.binding,
          preparedQuestions: [
            expect.objectContaining({ id: input.questions[0]!.id }),
          ],
        },
      });
    else
      expect(result).toEqual(
        {
          'wrong-reference': { status: 'invalid_output' },
          'copied-id': {
            status: 'unavailable',
            errorCode: 'provider_unavailable',
          },
          'wrong-model': {
            status: 'unavailable',
            errorCode: 'provider_unavailable',
          },
          unavailable: {
            status: 'unavailable',
            errorCode: 'provider_unavailable',
          },
          refused: { status: 'unavailable', errorCode: 'safety_refusal' },
          denied: { status: 'consent_required' },
          stale: { status: 'stale_source' },
          unsupported: {
            status: 'unavailable',
            errorCode: 'unsupported_capability',
          },
          cancelled: { status: 'cancelled' },
        }[mode],
      );
  },
);
