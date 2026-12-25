import {
  providerFailure,
  providerSuccess,
  type LanguageModelCapabilities,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import type {
  AppleFoundationModelsNativeBridge,
  AppleGenerationOptions,
  AppleModelAvailability,
  AppleRequestSession,
} from './types';
import {
  abortError,
  isAbortError,
  nativeBridgeFailure,
  nativeStreamPacket,
  appleAvailabilityFailure,
  analysisArguments,
  appleConversation,
  generateArguments,
  validateRequest,
} from './helpers';
import {
  runAppleNativeHandoff,
  beganAppleNativeStream,
  refusedAppleHandoff,
} from './nativeHandoff';
import { lookupAnswerStream } from './lookupAnswerStream';
import { appleReply, appleReplyPacket, withReplyOutputLimit } from './replyCompleteness';
import { textUpdate } from './streamTextUpdate';
import { AppleToolLifetime } from './toolLifetime';
import { APPLE_PCC_PROVIDER_CAPABILITIES, APPLE_PROVIDER_CAPABILITIES } from './capabilities';
export const APPLE_PROVIDER_ID = 'apple-foundation-models';
export const APPLE_PCC_PROVIDER_ID = 'apple-private-cloud-compute';
let requestSequence = 0;
export class AppleFoundationModelsProvider implements LanguageModelProvider {
  readonly kind = 'language-model' as const;
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: LanguageModelCapabilities;
  private readonly toolLifetime: AppleToolLifetime;
  constructor(
    private readonly native: AppleFoundationModelsNativeBridge,
    route: 'on-device' | 'private-cloud-compute' = 'on-device',
  ) {
    this.id = route === 'on-device' ? APPLE_PROVIDER_ID : APPLE_PCC_PROVIDER_ID;
    this.capabilities =
      route === 'on-device' ? APPLE_PROVIDER_CAPABILITIES : APPLE_PCC_PROVIDER_CAPABILITIES;
    this.displayName =
      route === 'on-device' ? 'Apple Foundation Models' : 'Apple Intelligence (PCC)';
    this.toolLifetime = new AppleToolLifetime((id) => native.cancel(id));
  }
  retireToolCallback = (response: LanguageModelResponse, callId: string) =>
    this.toolLifetime.retire(
      response,
      callId,
      this.id === APPLE_PROVIDER_ID ? this.native.retireToolCallback?.bind(this.native) : undefined,
    );
  getAvailability(): Promise<AppleModelAvailability> {
    return this.native.getAvailability();
  }
  async generate(
    request: LanguageModelRequest,
    options: AppleGenerationOptions = {},
  ): Promise<ProviderResult<LanguageModelResponse>> {
    const invalid = validateRequest(request);
    if (invalid) return providerFailure(invalid);
    if (options.signal?.aborted) throw abortError();
    let availability: AppleModelAvailability;
    try {
      availability = await this.native.getAvailability();
    } catch (error) {
      return providerFailure(nativeBridgeFailure(error));
    }
    const failure = appleAvailabilityFailure(availability, options.analysisContextWindow);
    if (failure) return providerFailure(failure);
    if (options.signal?.aborted) throw abortError();
    const requestId = this.nextRequestId();
    return this.generateCancellable(request, requestId, options);
  }
  async *stream(
    request: LanguageModelRequest,
    options: AppleGenerationOptions = {},
  ): AsyncIterable<ProviderResult<LanguageModelStreamEvent>> {
    const invalid = validateRequest(request);
    if (invalid) {
      yield providerFailure(invalid);
      return;
    }
    if (options.signal?.aborted) throw abortError();
    let availability: AppleModelAvailability;
    try {
      availability = await this.native.getAvailability();
    } catch (error) {
      yield providerFailure(nativeBridgeFailure(error));
      return;
    }
    const failure = appleAvailabilityFailure(availability, options.analysisContextWindow);
    if (failure) {
      yield providerFailure(failure);
      return;
    }
    if (options.signal?.aborted) throw abortError();
    const requestId = this.nextRequestId();
    let text = '';
    let completed = false;
    let startedNative = false;
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      if (startedNative) this.native.cancel(requestId);
    };
    options.signal?.addEventListener('abort', cancel);
    let finishTools: ReturnType<AppleToolLifetime['begin']> | undefined;
    try {
      finishTools = this.toolLifetime.begin(request, options.signal);
      const { lookupAnswer, repeated, replyOutputLimit } = options;
      const wire = withReplyOutputLimit(request, replyOutputLimit);
      // Only the local model starts a fresh session for the answer after a lookup.
      const fresh = lookupAnswer && this.capabilities.processing === 'on-device';
      const session = repeated ? 'repeat' : fresh ? 'fresh' : undefined;
      const args: [number?, AppleRequestSession?, (() => void)?] =
        this.capabilities.orderedStructuredStream || lookupAnswer
          ? [options.analysisContextWindow, session, cancel]
          : analysisArguments(options);
      const conversation = appleConversation(options);
      const started = await runAppleNativeHandoff(options, () => {
        startedNative = true;
        return beganAppleNativeStream(
          conversation
            ? this.native.stream(
                wire,
                requestId,
                options.analysisContextWindow,
                session,
                cancel,
                conversation,
              )
            : this.native.stream(wire, requestId, ...args),
        );
      });
      if (!started) {
        yield refusedAppleHandoff();
        return;
      }
      const packets = lookupAnswer
        ? lookupAnswerStream(started.value, options.signal, replyOutputLimit !== undefined)
        : started.value;
      for await (const packet of packets) {
        if (options.signal?.aborted) throw abortError();
        const result = nativeStreamPacket(
          appleReplyPacket(wire, packet, options),
          this.id === APPLE_PROVIDER_ID ? options.analysisContextWindow : undefined,
        );
        if (result.text !== undefined) {
          const update = textUpdate(text, result.text);
          text = result.text;
          if (update) yield providerSuccess(update);
        }
        if (result.failure) {
          if (packet.type === 'cancelled' && options.signal?.aborted) throw abortError();
          // Native already ended this request. A later cancel would name a finished one.
          completed = true;
          yield providerFailure(result.failure);
          return;
        }
        if (result.response) {
          if (options.signal?.aborted) throw abortError();
          if (!lookupAnswer && result.response.text !== text) {
            const update = textUpdate(text, result.response.text);
            if (update) yield providerSuccess(update);
          }
          for (const toolCall of result.response.toolCalls) {
            yield providerSuccess({ type: 'tool_call', toolCall });
          }
          completed = true;
          finishTools(result.response, requestId);
          yield providerSuccess({
            type: 'completed',
            response: result.response,
          });
          return;
        }
      }
      if (!completed) {
        yield providerFailure({
          code: 'internal_error',
          message: 'Apple Foundation Models ended its stream without a final response.',
          retryable: false,
        });
      }
    } catch (error) {
      if (options.signal?.aborted) throw abortError();
      yield providerFailure(nativeBridgeFailure(error));
    } finally {
      finishTools?.();
      options.signal?.removeEventListener('abort', cancel);
      if (!completed) cancel();
    }
  }
  private async generateCancellable(
    request: LanguageModelRequest,
    requestId: string,
    options: AppleGenerationOptions,
  ): Promise<ProviderResult<LanguageModelResponse>> {
    const { signal } = options;
    const wire = withReplyOutputLimit(request, options.replyOutputLimit);
    let cancelListener: (() => void) | undefined;
    let cancelled = false;
    let rejectAbort: ((error: Error) => void) | undefined;
    const aborted = signal
      ? new Promise<never>((_, reject) => {
          rejectAbort = reject;
        })
      : undefined;
    cancelListener = () => {
      if (cancelled) return;
      cancelled = true;
      this.native.cancel(requestId);
      rejectAbort?.(abortError());
    };
    let finishTools: ReturnType<AppleToolLifetime['begin']> | undefined;
    try {
      finishTools = this.toolLifetime.begin(request, signal);
      const began = await runAppleNativeHandoff(options, () => {
        if (signal?.aborted) throw abortError();
        signal?.addEventListener('abort', cancelListener!);
        return this.native.generate(wire, requestId, ...generateArguments(options));
      });
      if (!began && signal?.aborted) throw abortError();
      if (!began) return refusedAppleHandoff();
      const result = began.value;
      const native = signal
        ? await Promise.race([result, aborted as Promise<never>])
        : await result;
      const response = appleReply(wire, native, options);
      if (cancelled || signal?.aborted) throw abortError();
      finishTools(response, requestId);
      return providerSuccess(response);
    } catch (error) {
      if (cancelled || signal?.aborted || isAbortError(error)) throw abortError();
      return providerFailure(
        nativeBridgeFailure(
          error,
          this.id === APPLE_PROVIDER_ID ? options.analysisContextWindow : undefined,
        ),
      );
    } finally {
      finishTools?.();
      if (cancelListener) signal?.removeEventListener('abort', cancelListener);
    }
  }
  private nextRequestId(): string {
    requestSequence += 1;
    return this.id + '-' + requestSequence;
  }
}
