import { Alert } from 'react-native';
import { confirmDialog, presentConfirmation } from '../confirmDialog';

const dialog = {
  title: 'Title',
  message: 'Message',
  cancelLabel: 'Cancel',
  confirmLabel: 'Delete',
} as const;
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

beforeEach(() => alert.mockClear());

test('preserves cancel-first button order, localized labels, and destructive styling', async () => {
  const answer = confirmDialog({ ...dialog, tone: 'destructive' });
  const [title, message, buttons] = alert.mock.calls[0]!;
  expect([title, message]).toEqual([dialog.title, dialog.message]);
  expect(buttons?.map(({ text, style }) => ({ text, style }))).toEqual([
    { text: dialog.cancelLabel, style: 'cancel' },
    { text: dialog.confirmLabel, style: 'destructive' },
  ]);
  buttons?.[1]?.onPress?.();
  await expect(answer).resolves.toBe(true);
});

test.each(['cancel', 'dismiss'] as const)(
  '%s resolves false and rejects stale taps',
  async action => {
    const explicitDecline = jest.fn();
    const answer = confirmDialog({
      ...dialog,
      onExplicitDecline: explicitDecline,
    });
    const [, , buttons, options] = alert.mock.calls[0]!;
    if (action === 'cancel') buttons?.[0]?.onPress?.();
    else options?.onDismiss?.();
    buttons?.[0]?.onPress?.();
    buttons?.[1]?.onPress?.();
    await expect(answer).resolves.toBe(false);
    expect(explicitDecline).toHaveBeenCalledTimes(action === 'cancel' ? 1 : 0);
  },
);

test('does not open a dialog for an already aborted request', async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(
    confirmDialog({ ...dialog, signal: abort.signal }),
  ).resolves.toBe(false);
  expect(alert).not.toHaveBeenCalled();
});

test('an abort after presentation denies the request before a late confirmation', async () => {
  const abort = new AbortController();
  const answer = confirmDialog({ ...dialog, signal: abort.signal });
  abort.abort();
  alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
  await expect(answer).resolves.toBe(false);
});

test('a non-dismissible alert preserves the caller’s native options', async () => {
  const answer = confirmDialog({ ...dialog, dismissible: false });
  const [, , buttons, options] = alert.mock.calls[0]!;
  expect(options).toEqual({ cancelable: false });
  expect(buttons?.[1]).not.toHaveProperty('style');
  buttons?.[0]?.onPress?.();
  await expect(answer).resolves.toBe(false);
});

test('a native presentation error is not treated as explicit cancellation', async () => {
  const abort = new AbortController();
  const remove = jest.spyOn(abort.signal, 'removeEventListener');
  const nativeError = new Error('Synthetic presentation error');
  alert.mockImplementationOnce(() => {
    throw nativeError;
  });
  await expect(confirmDialog({ ...dialog, signal: abort.signal })).rejects.toBe(
    nativeError,
  );
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
});

describe('presentConfirmation', () => {
  const cancel = { text: 'Cancel', style: 'cancel' } as const;

  test('hands the exact buttons to the native alert and acts inside the press', () => {
    const order: string[] = [];
    const confirm = { text: 'Delete', onPress: () => order.push('confirmed') };
    presentConfirmation('Title', undefined, [cancel, confirm]);
    // A direct call without options has three arguments, so the helper must too.
    expect(alert.mock.calls).toEqual([['Title', undefined, [cancel, confirm]]]);
    expect(alert.mock.calls[0]).toHaveLength(3);
    alert.mock.calls[0]![2]![1]!.onPress!();
    order.push('after press');
    expect(order).toEqual(['confirmed', 'after press']);
  });

  test('leaves dismissal to the caller', () => {
    const options = { cancelable: true, onDismiss: jest.fn() };
    presentConfirmation('Title', 'Message', [cancel, { text: 'OK' }], options);
    expect(alert.mock.calls[0]![3]).toBe(options);
    expect(options.onDismiss).not.toHaveBeenCalled();
  });
});
