import { calendarDecisionsNativeTransport } from '../calendarDecisions/calendarDecisionsAdapter';
import { apiKeyCredentialStore } from '../apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import { geminiDecisionsProvider } from './geminiDecisionsIdentity';

type Input<T> = {
  readonly purpose: 'calendar' | 'meal-photo';
  readonly approvedCredentialEpoch: string;
  readonly body: string;
  readonly parse: (body: unknown, status: number) => T;
  readonly signal: AbortSignal;
  /** Existing feature grant, current exact recipient, selected model and source scope.
   * Must be read-only and valid up to and through final result publication. */
  current(): boolean;
  /** The calling feature owns its final irreversible send boundary. */
  beforeNativeStart(): boolean;
};

function port(purpose: Input<unknown>['purpose']) {
  const bridge = calendarDecisionsNativeTransport();
  const send =
    purpose === 'calendar'
      ? bridge?.postGeminiCalendar
      : purpose === 'meal-photo'
        ? bridge?.postGeminiMealPhotos
        : undefined;
  if (typeof bridge?.cancel === 'function' && typeof send === 'function')
    return { bridge, send };
}

export function hasGeminiDecisionsNativePort(
  purpose: Input<unknown>['purpose'],
) {
  return port(purpose) !== undefined;
}

let sequence = 0;

/** Shared by Calendar and closed day-photo classification only. No retries,
 * URL/headers from JS, generic generative fallback, or credential exposure. */
export async function sendGeminiDecisions<T>(
  input: Input<T>,
): Promise<T | undefined> {
  const descriptor = apiKeyProviderDescriptor(geminiDecisionsProvider);
  const native = port(input.purpose);
  if (
    !descriptor ||
    !native ||
    !/^[a-f0-9]{64}$/.test(input.approvedCredentialEpoch)
  )
    return;
  const { bridge, send } = native;
  const store = apiKeyCredentialStore(descriptor);
  const id = `gemini-${input.purpose}-decisions-${Date.now()}-${++sequence}`;
  let retired = false;
  let dispatched = false;
  const retire = () => {
    retired = true;
    if (dispatched) {
      try {
        bridge.cancel(id);
      } catch {
        // The locally retired request cannot publish.
      }
    }
  };
  const active = () => !retired && !input.signal.aborted && input.current();
  if (!active()) return;
  const unwatch = store.subscribe(retire);
  input.signal.addEventListener('abort', retire, { once: true });
  try {
    const owner = await store.consentCredential();
    if (
      !active() ||
      owner?.epoch !== input.approvedCredentialEpoch ||
      !owner.isCurrent()
    )
      return;
    const key = await store.requestKey(owner.epoch);
    if (
      !key ||
      !active() ||
      !owner.isCurrent() ||
      !input.beforeNativeStart() ||
      !active() ||
      !owner.isCurrent()
    )
      return;
    dispatched = true;
    const reply = await send.call(bridge, input.body, key, id);
    if (
      !active() ||
      !owner.isCurrent() ||
      typeof reply !== 'string' ||
      reply.length > 1_600_000
    )
      return;
    const decoded = JSON.parse(reply) as {
      body?: unknown;
      status?: unknown;
    } | null;
    if (
      typeof decoded?.body !== 'string' ||
      typeof decoded.status !== 'number' ||
      decoded.body.length > 262_144
    )
      return;
    return input.parse(JSON.parse(decoded.body) as unknown, decoded.status);
  } catch {
    return undefined;
  } finally {
    input.signal.removeEventListener('abort', retire);
    unwatch();
  }
}
