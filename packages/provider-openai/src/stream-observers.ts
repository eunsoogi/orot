import type { LanguageModelExecutionOptions } from '@orot/model-runtime';
import { observe } from './observe';
import type { ChatGPTPlanNativeEvent } from './native-contract';

type ProgressEvent = Extract<ChatGPTPlanNativeEvent, { type: 'progress' }>;

/**
 * Optional caller observers for one ChatGPT plan stream. They see that the
 * response started and that content-free progress arrived, which the
 * lookup-answer watchdog uses, but they never produce stream events and a
 * throwing observer cannot fail the stream.
 */
export class ChatGPTPlanStreamObservers {
  private started = false;

  constructor(
    private readonly onResponseStarted?: () => void,
    private readonly onProgress?: LanguageModelExecutionOptions['onProgress'],
  ) {}

  /** Reports the first valid start once. Returns false for a malformed id. */
  responseStarted(responseId: string | undefined): boolean {
    if (!responseId?.trim() || responseId.length > 200) return false;
    if (!this.started) {
      this.started = true;
      observe(() => this.onResponseStarted?.());
    }
    return true;
  }

  /** Reasoning or tool-argument output counts as progress; other kinds a
   * newer native side might send are ignored rather than trusted. */
  progress(event: ProgressEvent): void {
    const kind = event.kind;
    if (kind === 'reasoning' || kind === 'tool_arguments') observe(() => this.onProgress?.(kind));
  }
}
