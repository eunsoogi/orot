import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { captureDirectPhotoGroup } from '@orot/provider-openai';
import type { OwnedColdPhotoDisplay } from './ownedColdPhotoDisplay';

const replyPattern = /^photo-reply:[0-9a-f]{32}$/;
const tokenPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const retiredEvent = 'OwnedColdPhotoDisplayRetired';

export interface OwnedColdPhotoNativePort {
  /** Generation is only a routing hint. Resolve exact session ownership,
   * separate enrollment and the UIKit attachment inside the canonical owner. */
  openOwnedColdPhotoDisplay(generation: string): Promise<unknown>;
  /** Synchronous sticky probes of native admission, with no file IO or SQL. */
  isOwnedColdPhotoDisplayCurrent(token: string): boolean;
  admitsOwnedColdPhotoReply(token: string, replyId: string): boolean;
  /** Prove the exact ordered group before and after IO. Return an atomic,
   * bounded projection, identified by token and replyId, or return null. */
  readOwnedColdPhotoReply(token: string, replyId: string): Promise<unknown>;
  /** Release both pending and returned bytes for this exact scoped borrow. */
  releaseOwnedColdPhotoReply(token: string, replyId: string): void;
  closeOwnedColdPhotoDisplay(token: string): void;
  subscribeRetirement(listener: (token: unknown) => void): () => void;
}

/** A partial or old native runtime has no read authority. */
export function ownedColdPhotoNativePort():
  OwnedColdPhotoNativePort | undefined {
  if (Platform.OS !== 'ios') return;
  const native = NativeModules.OwnedColdPhotoDisplayModule as
    | (Omit<OwnedColdPhotoNativePort, 'subscribeRetirement'> & {
        addListener(event: string): void;
        removeListeners(count: number): void;
      })
    | undefined;
  if (
    !native ||
    !(
      [
        'openOwnedColdPhotoDisplay',
        'isOwnedColdPhotoDisplayCurrent',
        'admitsOwnedColdPhotoReply',
        'readOwnedColdPhotoReply',
        'releaseOwnedColdPhotoReply',
        'closeOwnedColdPhotoDisplay',
        'addListener',
        'removeListeners',
      ] as const
    ).every(method => typeof native[method] === 'function')
  )
    return;
  const events = new NativeEventEmitter(native);
  return {
    openOwnedColdPhotoDisplay: native.openOwnedColdPhotoDisplay.bind(native),
    isOwnedColdPhotoDisplayCurrent:
      native.isOwnedColdPhotoDisplayCurrent.bind(native),
    admitsOwnedColdPhotoReply: native.admitsOwnedColdPhotoReply.bind(native),
    readOwnedColdPhotoReply: native.readOwnedColdPhotoReply.bind(native),
    releaseOwnedColdPhotoReply: native.releaseOwnedColdPhotoReply.bind(native),
    closeOwnedColdPhotoDisplay: native.closeOwnedColdPhotoDisplay.bind(native),
    subscribeRetirement(listener) {
      const subscription = events.addListener(retiredEvent, listener);
      return () => subscription.remove();
    },
  };
}

function bestEffort(action: () => void) {
  try {
    action();
  } catch {
    /* Local cancellation stays sticky if the bridge is lost. */
  }
}

/** Adapt one independently issued native token. The UI can narrow the loan
 * but can never choose its canonical database session or grant a reply. */
export async function openOwnedColdPhotoDisplay(
  port: OwnedColdPhotoNativePort,
  routeGeneration: string,
  sessionId: number,
  route: AbortSignal,
): Promise<OwnedColdPhotoDisplay | undefined> {
  if (route.aborted || !tokenPattern.test(routeGeneration)) return;
  const token = await port.openOwnedColdPhotoDisplay(routeGeneration);
  if (typeof token !== 'string' || !tokenPattern.test(token)) return;
  const lifetime = new AbortController();
  const generation = {};
  const reads = new Set<string>();
  let unsubscribe: (() => void) | undefined;
  const close = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    route.removeEventListener('abort', close);
    bestEffort(() => unsubscribe?.());
    bestEffort(() => port.closeOwnedColdPhotoDisplay(token));
  };
  const current = () =>
    !route.aborted &&
    !lifetime.signal.aborted &&
    port.isOwnedColdPhotoDisplayCurrent(token) === true &&
    !lifetime.signal.aborted;
  const admits = (replyId: string) =>
    replyPattern.test(replyId) &&
    current() &&
    port.admitsOwnedColdPhotoReply(token, replyId) === true &&
    !lifetime.signal.aborted;
  try {
    unsubscribe = port.subscribeRetirement(retired => {
      if (retired === token) close();
    });
    if (lifetime.signal.aborted) bestEffort(unsubscribe);
    if (!current()) {
      close();
      return;
    }
    route.addEventListener('abort', close, { once: true });
    return {
      sessionId,
      generation,
      signal: lifetime.signal,
      current,
      admits,
      async read(replyId, request) {
        if (request.aborted || reads.has(replyId) || !admits(replyId))
          return null;
        reads.add(replyId);
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          reads.delete(replyId);
          request.removeEventListener('abort', release);
          lifetime.signal.removeEventListener('abort', release);
          bestEffort(() => port.releaseOwnedColdPhotoReply(token, replyId));
        };
        request.addEventListener('abort', release, { once: true });
        lifetime.signal.addEventListener('abort', release, { once: true });
        let hasLoan = false;
        try {
          const packet = await port.readOwnedColdPhotoReply(token, replyId);
          if (
            request.aborted ||
            !admits(replyId) ||
            !packet ||
            typeof packet !== 'object'
          )
            return null;
          const result = packet as Record<string, unknown>;
          if (result.token !== token || result.replyId !== replyId) return null;
          const jpegs = captureDirectPhotoGroup(result.jpegs);
          if (!jpegs) return null;
          hasLoan = true;
          return { photoReplyId: replyId, generation, jpegs };
        } finally {
          if (!hasLoan) release();
        }
      },
    };
  } catch {
    close();
    return undefined;
  }
}
