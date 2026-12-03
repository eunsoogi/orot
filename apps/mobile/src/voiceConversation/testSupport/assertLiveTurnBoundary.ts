import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import type { LiveCommonRegistration } from '../nativeLiveCommonConversation';
import {
  assertFakeLiveCommonResult,
  type fakeLiveCommonNative,
} from './fakeLiveCommonNative';

type Bridge = ReturnType<typeof fakeLiveCommonNative>;

export async function assertPreparedCatalog(
  native: Bridge,
  callId: string,
  mode: string,
  registration: LiveCommonRegistration,
) {
  await waitFor(() =>
    expect(native.attestLiveCommonConversationTurn).toHaveBeenCalledTimes(1),
  );
  expect(
    native.attestLiveCommonConversationTurn.mock.calls[0]?.slice(0, 6),
  ).toEqual([
    callId,
    'native-session',
    'delegation-' + mode,
    'response-' + mode,
    mode,
    'tool-' + mode,
  ]);
  expect(
    JSON.parse(native.attestLiveCommonConversationTurn.mock.calls[0]![6]),
  ).toEqual(
    registration.tools.map(tool => ({ ...tool, canonicalId: tool.name })),
  );
}

export async function assertStopBeforeSettlement(
  bridge: Bridge,
  signal: () => AbortSignal | undefined,
  release: () => void,
  stockFinished: Promise<unknown> | undefined,
) {
  await fireEvent.press(screen.getByTestId('voice-call-end'));
  expect(signal()?.aborted).toBe(true);
  await act(async () => {
    release();
    await stockFinished;
  });
  expect(bridge.closeLiveCall).toHaveBeenCalledTimes(1);
  assertNoLiveResult(bridge);
}

export function assertNoInlineLiveToolReview(
  alert: unknown,
  onSend: jest.Mock,
) {
  expect(screen.queryByTestId('live-tool-confirmation-inline')).toBeNull();
  expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
  expect(alert).not.toHaveBeenCalled();
  expect(onSend).not.toHaveBeenCalled();
}
export function assertListeningAfterRetirement() {
  const listening = t('ragConversation.voice.listeningAutomatically');
  expect(screen.getByText(listening)).toBeVisible();
  expect(
    screen.getByLabelText(
      t('realtimeDisplay.user') + ': Synthetic follow-up spoken turn',
    ),
  ).toBeVisible();
}
export async function assertRetiredReadCannotSettle(
  bridge: Bridge,
  read: { mock: { calls: readonly unknown[] } },
  release: () => void,
  stockFinished: Promise<unknown> | undefined,
) {
  const currentReads = read.mock.calls.length;
  expect(currentReads).toBeGreaterThan(1);
  await act(async () => {
    release();
    await stockFinished;
  });
  expect(read).toHaveBeenCalledTimes(currentReads);
  expect(bridge.claimLiveCommonConversationResult).toHaveBeenCalledTimes(1);
  expect(bridge.settleLiveCommonConversationResult).toHaveBeenCalledTimes(1);
}

export async function assertGrantedHealthResult(
  native: Bridge,
  read: unknown,
  challenge: string,
) {
  await waitFor(() =>
    expect(native.settleLiveCommonConversationResult).toHaveBeenCalledTimes(1),
  );
  expect(assertFakeLiveCommonResult(native).challenge).toBe(challenge);
  expect(read).toHaveBeenCalled();
}

export async function assertSuccessorHealthResult(
  bridge: Bridge,
  callId: string,
) {
  // A stuck, superseded stock read must not block a new turn on the same call.
  await waitFor(() =>
    expect(bridge.settleLiveCommonConversationResult).toHaveBeenCalledTimes(1),
  );
  expect(assertFakeLiveCommonResult(bridge)).toEqual({
    id: callId,
    challenge: 'successor',
  });
  await expect(
    bridge.settleLiveCommonConversationResult.mock.results[0]?.value,
  ).resolves.toBe(true);
}

export function assertNoLiveResult(native: Bridge) {
  expect(native.claimLiveCommonConversationResult).not.toHaveBeenCalled();
  expect(native.settleLiveCommonConversationResult).not.toHaveBeenCalled();
}
