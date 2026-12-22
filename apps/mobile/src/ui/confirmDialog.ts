import { Alert, type AlertButton, type AlertOptions } from 'react-native';

type Confirmation = {
  title: string;
  message?: string;
  cancelLabel: string;
  confirmLabel: string;
  tone?: AlertButton['style'];
  dismissible?: boolean;
  signal?: AbortSignal;
  onExplicitDecline?: () => void;
};

type CancelButton = AlertButton & { readonly style: 'cancel' };

/**
 * Ask once and act inside the button's own callback. Use this when the action, its ownership
 * check or a retired guard must run synchronously on the press: awaiting `confirmDialog`
 * instead would move that work to a later microtask. The native alert receives exactly these
 * buttons and options, so dismissal stays the caller's choice.
 */
export function presentConfirmation(
  title: string,
  message: string | undefined,
  [cancel, confirm]: readonly [cancel: CancelButton, confirm: AlertButton],
  options?: AlertOptions,
): void {
  // Leave the argument out instead of passing undefined, as a direct call would.
  if (options) Alert.alert(title, message, [cancel, confirm], options);
  else Alert.alert(title, message, [cancel, confirm]);
}

/** An aborted or dismissed prompt cannot later authorize an action. Native
 * presentation is left alone on abort; subsequent button events are ignored. */
export function confirmDialog({
  title,
  message,
  cancelLabel,
  confirmLabel,
  tone,
  dismissible = true,
  signal,
  onExplicitDecline,
}: Confirmation): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (approved: boolean) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      resolve(approved && !signal?.aborted);
    };
    const cancel = () => finish(false);
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      Alert.alert(
        title,
        message,
        [
          {
            text: cancelLabel,
            style: 'cancel',
            onPress: () => {
              if (settled) return;
              cancel();
              onExplicitDecline?.();
            },
          },
          {
            text: confirmLabel,
            ...(tone === undefined ? {} : { style: tone }),
            onPress: () => finish(true),
          },
        ],
        dismissible
          ? { cancelable: true, onDismiss: cancel }
          : { cancelable: false },
      );
    } catch (error) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancel);
      // Callers distinguish a prompt that failed to open from a person declining.
      reject(error);
    }
  });
}

// Synthetic comparison input 2.
