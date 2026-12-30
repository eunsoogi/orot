import { fixture } from '../testSupport/settingsConsentRevocationFixture';
import {
  canReuseConsent,
  consentRevision,
} from '../../agent/execution/consentRevision';
import {
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../inferenceConsentStorage';
import { settingsConsentSlots } from '../settingsConsentStorage';

test('withdrawing overseas alone stops running work at once and changes no transfer consent', async () => {
  const f = await fixture();
  try {
    const read = () =>
      Promise.all(settingsConsentSlots.map(slot => f.grants.read(slot)));
    const before = await read();
    expect(before).not.toContain(null);
    const owners = [...f.owners.values()];
    const states = await Promise.all(owners.map(owner => owner.current()));
    const witnesses = owners.map((owner, index) =>
      owner.witness(states[index]!.generation),
    );
    expect(witnesses.map(witness => witness())).not.toContain(false);
    const stopped = owners.map(owner => {
      const listener = jest.fn();
      owner.subscribe(listener);
      return listener;
    });
    const revision = consentRevision();
    f.choose.mockRejectedValueOnce(new Error('Synthetic write failure'));
    const withdrawing = withdrawOverseasTransfer();
    // Before anything is awaited.
    expect(witnesses.map(witness => witness())).not.toContain(true);
    for (const listener of stopped) expect(listener).toHaveBeenCalledTimes(1);
    expect(consentRevision()).toBe(revision + 1);
    expect(canReuseConsent()).toBe(false);
    await expect(withdrawing).rejects.toThrow('Synthetic write failure');
    expect(canReuseConsent()).toBe(false);

    // Withdrawing the other consent does not end the stop of the one that failed.
    await resetInferenceConsentReceipts();
    expect(canReuseConsent()).toBe(false);
    await withdrawOverseasTransfer();
    expect(canReuseConsent()).toBe(true);
    expect(f.choose.mock.calls).toEqual([
      [{ overseasTransfer: false }],
      [{ overseasTransfer: false }],
    ]);
  } finally {
    f.connection.close();
  }
});

test('the transfer consents, their owners and both meal switches outlive an overseas withdrawal', async () => {
  const f = await fixture();
  try {
    const read = () =>
      Promise.all(
        settingsConsentSlots.map(async slot => [
          await f.grants.read(slot),
          await f.owners.get(slot)!.current(),
          await f.create(slot).current(),
        ]),
      );
    const before = await read();
    await withdrawOverseasTransfer();
    expect(await read()).toEqual(before);
    expect(f.legacyClear).not.toHaveBeenCalled();
    expect(f.analysisSwitch).not.toHaveBeenCalled();
  } finally {
    f.connection.close();
  }
});
