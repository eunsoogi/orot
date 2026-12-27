import { optionalNativeModule } from '../native/requireNativeModule';
import { Platform } from 'react-native';
import type {
  NativeChatGPTEncounterPageOwner,
  NativePlanPageEntry,
} from './chatGPTPlanPageDispatch';

/** Only the dedicated native module may implement this contract. Prepare does
 * not arm; native validates the page against a separately issued, live permit.
 * Arm returns true only after synchronous same-actor native claim and resume. */
export interface SelectedPlanPageBridge {
  readonly supportsSelectedEncounterPageOwnerV1: true;
  hasSelectedEncounterPageIssuer(): Promise<boolean>;
  prepareSelectedEncounterPage(
    entry: NativePlanPageEntry,
  ): Promise<string | null>;
  armSelectedEncounterPage(token: string): Promise<boolean>;
  retireSelectedEncounterPage(token: string): Promise<unknown>;
  completeSelectedEncounterPage(
    token: string,
  ): Promise<
    string | import('@orot/model-runtime').ToolCall | { cut: true } | null
  >;
}

/** Discover only the dedicated transport. Native preparation remains
 * responsible for proving the current recording, selection and consent. */
export function selectedPlanPageNativeOwner(
  candidate: unknown = optionalNativeModule('OrotSelectedEncounterPageOwner'),
):
  | (NativeChatGPTEncounterPageOwner & { isReady(): Promise<boolean> })
  | undefined {
  if (Platform.OS !== 'ios' || !candidate || typeof candidate !== 'object')
    return;
  const native = candidate as Partial<SelectedPlanPageBridge>;
  if (
    native.supportsSelectedEncounterPageOwnerV1 !== true ||
    typeof native.hasSelectedEncounterPageIssuer !== 'function' ||
    typeof native.prepareSelectedEncounterPage !== 'function' ||
    typeof native.armSelectedEncounterPage !== 'function' ||
    typeof native.retireSelectedEncounterPage !== 'function' ||
    typeof native.completeSelectedEncounterPage !== 'function'
  )
    return;
  const module = native as SelectedPlanPageBridge;
  return {
    async isReady() {
      try {
        return (await module.hasSelectedEncounterPageIssuer()) === true;
      } catch {
        return false;
      }
    },
    async prepare(entry, signal) {
      if (signal.aborted) return null;
      const token = await module.prepareSelectedEncounterPage(entry);
      if (typeof token !== 'string' || !token || token.length > 128)
        return null;
      let retired = false;
      let armed = false;
      const cancel = () => {
        if (retired) return;
        retired = true;
        // An async retire is not proof that a provider never started; native
        // owns admission/cancellation and must reject retired leases itself.
        try {
          module.retireSelectedEncounterPage(token).catch(() => undefined);
        } catch {
          // JS denies all late output even if its retire command cannot queue.
        }
      };
      if (signal.aborted) {
        cancel();
        return null;
      }
      return {
        cancel,
        async admitAndSubmit() {
          if (retired || armed || signal.aborted) return null;
          armed = true;
          if (
            (await module.armSelectedEncounterPage(token)) !== true ||
            retired ||
            signal.aborted
          ) {
            cancel();
            return null;
          }
          return {
            stop: cancel,
            terminal: module
              .completeSelectedEncounterPage(token)
              .then(text =>
                retired || signal.aborted || !text
                  ? null
                  : typeof text === 'string'
                    ? { text }
                    : 'cut' in text
                      ? { text: '', cut: true as const }
                      : { text: '', call: text },
              ),
          };
        },
      };
    },
  };
}
