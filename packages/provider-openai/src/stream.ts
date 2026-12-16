import { MidTurnSteering } from './mid-turn-steering';
import { normalizeToolCall, normalizeToolCalls, sameToolCall } from './stream-tool-calls';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelExecutionOptions,
  type LanguageModelResponse,
  type LanguageModelStreamEvent,
  type ProviderResult,
  type ToolCall,
} from '@orot/model-runtime';
import { EventQueue } from './event-queue';
import { observe } from './observe';
import { toProviderError } from './errors';
import type { ChatGPTPlanProviderOptions } from './provider';
import type { ChatGPTPlanNativeEvent } from './native-contract';
import { prepareRequest } from './request-mapper';
import type { CompletedContinuationCache } from './completed-continuation';
import { nativeResponse } from './usage';
export function createChatGPTPlanStream(
  options: ChatGPTPlanProviderOptions,
  nextRequestID: () => string,
  request: LanguageModelRequest,
  continuationsByCallID: CompletedContinuationCache,
  steering?: LanguageModelExecutionOptions['midTurnSteering'],
  onResponseStarted?: () => void,
  onProgress?: LanguageModelExecutionOptions['onProgress'],
): AsyncIterable<ProviderResult<LanguageModelStreamEvent>> {
  return {
    [Symbol.asyncIterator]() {
      return new ChatGPTPlanStreamIterator(
        options,
        nextRequestID(),
        request,
        continuationsByCallID,
        steering,
        onResponseStarted,
        onProgress,
      );
    },
  };
}

class ChatGPTPlanStreamIterator implements AsyncIterator<ProviderResult<LanguageModelStreamEvent>> {
  private readonly steering: MidTurnSteering;
  private prepared: ReturnType<typeof prepareRequest>;
  private readonly queue = new EventQueue<ChatGPTPlanNativeEvent>();
  private unsubscribe = () => {};
  private startTask: Promise<void> | undefined;
  private closed = false;
  private terminal = false;
  private responseStarted = false;
  private nativeCancellationSent = false;
  private readonly streamedToolCalls = new Map<string, ToolCall>();
  private pendingToolCalls: ToolCall[] = [];
  private pendingResponse: LanguageModelResponse | undefined;
  private readonly cancelled: Promise<void>;
  private resolveCancellation!: () => void;

  constructor(
    private readonly options: ChatGPTPlanProviderOptions,
    private readonly requestID: string,
    request: LanguageModelRequest,
    private readonly continuationsByCallID: CompletedContinuationCache,
    steering?: LanguageModelExecutionOptions['midTurnSteering'],
    private readonly onResponseStarted?: () => void,
    private readonly onProgress?: LanguageModelExecutionOptions['onProgress'],
  ) {
    this.steering = new MidTurnSteering(options, requestID, steering);
    this.prepared = prepareRequest(options.model.slug, request, continuationsByCallID);
    this.cancelled = new Promise((resolve) => {
      this.resolveCancellation = resolve;
    });
  }

  [Symbol.asyncIterator](): AsyncIterator<ProviderResult<LanguageModelStreamEvent>> {
    return this;
  }

  async next(): Promise<IteratorResult<ProviderResult<LanguageModelStreamEvent>>> {
    if (this.closed) return { done: true, value: undefined };
    if (!this.startTask) this.prepared = this.continuationsByCallID.choose(this.prepared);
    const prepared = this.prepared;
    if (!prepared.ok) return this.emit(providerFailure(prepared.error));
    if (this.pendingToolCalls.length) {
      const toolCall = this.pendingToolCalls.shift()!;
      return { done: false, value: providerSuccess({ type: 'tool_call', toolCall }) };
    }
    if (this.pendingResponse) {
      const response = this.pendingResponse;
      this.pendingResponse = undefined;
      return this.finish(providerSuccess({ type: 'completed', response }), true);
    }
    try {
      const started = await Promise.race([
        this.start(prepared.value).then(() => true),
        this.cancelled.then(() => false),
      ]);
      if (!started || this.closed) return { done: true, value: undefined };
      const event = await this.queue.next();
      if (this.closed) return { done: true, value: undefined };
      if (!event) {
        return this.finish(
          providerFailure({
            code: 'provider_unavailable',
            message: 'ChatGPT ended the stream before completing the response.',
            retryable: false,
          }),
          true,
        );
      }
      if (event.type === 'response_started') {
        if (!event.responseId?.trim() || event.responseId.length > 200)
          return this.finish(malformedResponse());
        if (!this.responseStarted) {
          this.responseStarted = true;
          observe(() => this.onResponseStarted?.());
        }
        return this.next();
      }
      if (event.type === 'progress') {
        // Content-free reasoning or tool-argument output: lookup-answer progress, never an event.
        const kind = event.kind;
        if (kind === 'reasoning' || kind === 'tool_arguments')
          observe(() => this.onProgress?.(kind));
        return this.next();
      }
      if (event.type === 'steering_ready' || event.type === 'steering') {
        await this.steering.handle(event);
        return this.next();
      }
      if (event.type === 'text_snapshot') {
        if (!this.steering.permitsSnapshot() || this.streamedToolCalls.size)
          return this.finish(malformedResponse());
        return { done: false, value: providerSuccess({ type: 'text_snapshot', text: event.text }) };
      }
      if (event.type === 'text_delta') {
        return { done: false, value: providerSuccess({ type: 'text_delta', text: event.text }) };
      }
      if (event.type === 'tool_call') {
        if (prepared.value.toolChoice === 'none') return this.finish(malformedResponse());
        const toolCall = normalizeToolCall(event.toolCall);
        if (!toolCall || this.streamedToolCalls.has(toolCall.id))
          return this.finish(malformedResponse());
        this.streamedToolCalls.set(toolCall.id, toolCall);
        return { done: false, value: providerSuccess({ type: 'tool_call', toolCall }) };
      }
      if (event.type === 'failed')
        return this.finish(providerFailure(toProviderError(event.error)), true);
      // Deltas are previews. The validated terminal packet owns private text.
      if (typeof event.text !== 'string') return this.finish(malformedResponse(), true);
      const toolCalls = normalizeToolCalls(event.toolCalls ?? []);
      if (
        !toolCalls ||
        (prepared.value.toolChoice === 'none' && toolCalls.length) ||
        !this.streamedCallsMatch(toolCalls)
      )
        return this.finish(malformedResponse(), true);
      const response = nativeResponse(event, toolCalls);
      this.continuationsByCallID.settle(prepared.consumedContinuations, toolCalls, event);
      const missingCalls = toolCalls.filter((toolCall) => !this.streamedToolCalls.has(toolCall.id));
      if (missingCalls.length) {
        this.pendingToolCalls = missingCalls;
        this.pendingResponse = response;
        const first = this.pendingToolCalls.shift()!;
        return { done: false, value: providerSuccess({ type: 'tool_call', toolCall: first }) };
      }
      return this.finish(providerSuccess({ type: 'completed', response }), true);
    } catch (error) {
      if (this.closed) return { done: true, value: undefined };
      return this.finish(providerFailure(toProviderError(error)));
    }
  }

  async return(): Promise<IteratorResult<ProviderResult<LanguageModelStreamEvent>>> {
    this.close();
    return { done: true, value: undefined };
  }

  async throw(error?: unknown): Promise<IteratorResult<ProviderResult<LanguageModelStreamEvent>>> {
    this.close();
    throw error;
  }
  private start(
    request: Extract<ReturnType<typeof prepareRequest>, { ok: true }>['value'],
  ): Promise<void> {
    if (!this.startTask) {
      this.steering.assertSupported();
      this.unsubscribe = this.options.bridge.subscribe((event) => {
        if (event.requestId === this.requestID) this.queue.push(event);
      });
      const start = this.steering.enabled
        ? this.options.bridge.startSteerableResponse!
        : this.options.bridge.startResponse;
      this.startTask = start
        .call(this.options.bridge, this.requestID, this.options.issuedClientID, {
          ...request,
          transportScope: this.options.transportScope,
        })
        .then(() => {
          // A stop sent before acknowledgment may have missed native registration.
          this.nativeCancellationSent = false;
          if (this.closed && !this.terminal) this.cancelNativeRequest();
        });
    }
    return this.startTask;
  }

  private emit(
    value: ProviderResult<LanguageModelStreamEvent>,
  ): IteratorResult<ProviderResult<LanguageModelStreamEvent>> {
    this.close();
    return { done: false, value };
  }

  private finish(
    value: ProviderResult<LanguageModelStreamEvent>,
    nativeTerminal = false,
  ): IteratorResult<ProviderResult<LanguageModelStreamEvent>> {
    this.terminal = nativeTerminal;
    this.close();
    return { done: false, value };
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    this.steering.close();
    this.resolveCancellation();
    this.queue.close();
    this.unsubscribe();
    if (!this.terminal && this.startTask) this.cancelNativeRequest();
  }
  private cancelNativeRequest(): void {
    if (this.nativeCancellationSent) return;
    this.nativeCancellationSent = true;
    this.options.bridge.cancelResponse(this.requestID);
  }

  private streamedCallsMatch(finalCalls: readonly ToolCall[]): boolean {
    if (this.streamedToolCalls.size > finalCalls.length) return false;
    return [...this.streamedToolCalls.values()].every((streamed) => {
      const final = finalCalls.find((candidate) => candidate.id === streamed.id);
      return final !== undefined && sameToolCall(streamed, final);
    });
  }
}

const malformedResponse = (message = 'ChatGPT returned malformed function-call data.') =>
  providerFailure({ code: 'malformed_response', message, retryable: false });
