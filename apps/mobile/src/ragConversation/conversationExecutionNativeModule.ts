import { NativeEventEmitter } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { optionalNativeModule } from '../native/requireNativeModule';

type NativeExecution = {
  isPreparedOrdinaryLocalModel?(): Promise<boolean>;
  ordinaryLocalToolCallsAvailable?(): Promise<unknown>;
  selectPreparedOrdinaryLocalModel?(): Promise<boolean>;
  openOrdinaryLocalText?(correlation: string): Promise<unknown>;
  runOrdinaryLocalText?(
    correlation: string,
    token: string,
    // The wrapper, never literal user text, carries roles and admitted controls.
    input: string | { readonly messageEnvelope: string },
  ): Promise<unknown>;
  cancelOrdinaryLocalText?(correlation: string): void;
  ordinaryStockFallbackAllowed?(): Promise<boolean>;
  retireOrdinaryLocalModel?(overrideCommitted: boolean): Promise<void>;
  processIdentity?(): Promise<unknown>;
  encounterProtectedDataGeneration?(): Promise<unknown>;
  dailyReportPresentationState?(): Promise<unknown>;
  begin(requestId: string): Promise<boolean>;
  beginPreparation?(attemptId: string): Promise<boolean>;
  end(requestId: string): void;
  work?(requestId: string, active: boolean): void;
  answered?(requestId: string): void;
  reportStatus?(
    requestId: string,
    stage:
      | import('./conversationBackgroundStatus').ConversationBackgroundStage
      | 'answered',
  ): void;
  committed?(requestId: string): void;
  isActive(requestId: string): Promise<boolean>;
  isContinuedWorkCurrent?(requestId: string): Promise<boolean>;
  isPauseCurrent?(requestId: string, warning: string): Promise<boolean>;
  protectedDataAvailable(): Promise<boolean>;
  addListener(event: string): void;
  removeListeners(count: number): void;
};

export function optionalConversationExecutionModule() {
  return optionalNativeModule<NativeExecution>('ConversationExecutionModule');
}

/** These existing native signals only retire a mounted local reply; a positive
 * event must never restore prior text or grant another ordinary turn. */
export function subscribeToOrdinaryLocalPresentationRetirement(
  bridge: NativeExecution,
  retire: () => void,
) {
  let native: { remove(): void } | undefined;
  try {
    native = new NativeEventEmitter(bridge).addListener(
      'ConversationExecutionChanged',
      (event: { kind?: unknown; available?: unknown } | null) => {
        if (
          event?.kind === 'ordinaryLocalChoiceChanged' ||
          (event?.kind === 'protectedData' && event.available === false)
        )
          retire();
      },
    );
  } catch {
    retire();
    return;
  }
  const phase = subscribeToAppStateChanges(status => {
    if (status !== 'active') retire();
  });
  return () => {
    native?.remove();
    phase.remove();
  };
}

// Existing native ordinary selection is a veto only; stock still authorizes its own send.
export function observeOrdinaryStockAttachment() {
  const bridge = optionalConversationExecutionModule();
  if (!bridge?.openOrdinaryLocalText && !bridge?.ordinaryStockFallbackAllowed)
    return undefined;
  const controller = new AbortController();
  const stop = () => controller.abort();
  let observe: { remove(): void } | undefined;
  if (bridge.ordinaryStockFallbackAllowed) {
    try {
      observe = new NativeEventEmitter(bridge).addListener(
        'ConversationExecutionChanged',
        (event: { kind?: unknown } | null) => {
          if (event?.kind === 'ordinaryLocalChoiceChanged') stop();
        },
      );
    } catch {
      stop();
    }
  }
  return {
    signal: controller.signal,
    async allowed() {
      try {
        return (
          !controller.signal.aborted &&
          (await bridge.ordinaryStockFallbackAllowed?.()) === true &&
          !controller.signal.aborted
        );
      } catch {
        return false;
      }
    },
    dispose() {
      observe?.remove();
    },
  };
}

export function runWithOrdinaryStockAttachment(
  current: () => boolean,
  onUnsupported: (() => void) | undefined,
  run: (veto?: AbortSignal) => void | Promise<unknown>,
) {
  const fence = onUnsupported ? observeOrdinaryStockAttachment() : undefined;
  if (!fence) {
    if (current()) Promise.resolve(run()).catch(() => {});
    return;
  }
  fence
    .allowed()
    .then(allowed => {
      if (!current()) return;
      if (!allowed || fence.signal.aborted) {
        onUnsupported?.();
        return;
      }
      return run(fence.signal);
    })
    .finally(fence.dispose)
    .catch(() => {});
}
