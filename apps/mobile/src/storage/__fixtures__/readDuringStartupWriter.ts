import { DeviceEventEmitter } from 'react-native';
import * as settlement from '../independentReadSettlement';
import { readStartupOverviewSavedSession } from '../startupOverviewSavedSession';

export function startupReadGate() {
  let release!: () => void;
  const reached = new Promise<void>(resolve => {
    release = resolve;
  });
  return { reached, release };
}

/** Hold a real guarded writer and synchronize on the real settlement listener. */
export async function readDuringStartupWriter(
  input: Parameters<typeof readStartupOverviewSavedSession>[0],
  evidence: string[],
  revoke: boolean,
) {
  const entered = startupReadGate();
  const exit = startupReadGate();
  const registered = startupReadGate();
  const original = settlement.settleKnownIndependentRead;
  const observer = jest.spyOn(settlement, 'settleKnownIndependentRead');
  observer.mockImplementation((owner, timeout, signal, result) => {
    const priorListeners = owner.settleListeners?.size ?? 0;
    const waiting = original(owner, timeout, signal, result);
    if ((owner.settleListeners?.size ?? 0) === priorListeners + 1)
      registered.release();
    return waiting;
  });
  const writer = input.database.transaction(async tx => {
    await tx.execute('CREATE TABLE synthetic_startup_writer (id INTEGER)');
    entered.release();
    await exit.reached;
  });
  let reading: ReturnType<typeof readStartupOverviewSavedSession>;
  try {
    await Promise.race([entered.reached, writer]);
    evidence.length = 0;
    reading = readStartupOverviewSavedSession(input);
    await Promise.race([
      registered.reached,
      reading.then(() => {
        throw new Error('The read settled before registering a writer wait.');
      }),
    ]);
    expect(evidence).toEqual([]);
    if (revoke) {
      DeviceEventEmitter.emit('ConversationExecutionChanged', {
        kind: 'protectedData',
        available: false,
      });
      await expect(reading).resolves.toEqual({ status: 'unavailable' });
      expect(evidence).toEqual([]);
    }
  } finally {
    observer.mockRestore();
    exit.release();
    await writer;
  }
  return reading;
}
