import { fixture } from '../testSupport/settingsConsentRevocationFixture';
import { canReuseConsent } from '../../agent/execution/consentRevision';
import { resetInferenceConsentReceipts } from '../inferenceConsentStorage';
import { settingsConsentAuthority } from '../settingsConsentAuthority';
import { settingsConsentSlots } from '../settingsConsentStorage';

test('SQL cleanup failure cannot resurrect grants after a recreated authority owner', async () => {
  const f = await fixture();
  try {
    const current = await f.owners.get('conversation')!.current();
    const witness = f.owners.get('conversation')!.witness(current!.generation);
    const invalidated = jest.fn();
    f.owners.get('conversation')!.subscribe(invalidated);
    jest
      .spyOn(f.grants, 'clear')
      .mockRejectedValueOnce(new Error('Synthetic cleanup failure'));
    const resetting = resetInferenceConsentReceipts();
    expect(witness()).toBe(false);
    expect(invalidated).toHaveBeenCalledTimes(1);
    await expect(resetting).rejects.toThrow('Synthetic cleanup failure');
    expect(canReuseConsent()).toBe(false);
    expect(await f.grants.read('conversation')).not.toBeNull();
    for (const slot of settingsConsentSlots)
      expect(await f.create(slot).current()).toBeNull();
    // The other steps were still tried.
    expect(f.legacyClear).toHaveBeenCalledTimes(1);
    expect(f.analysisSwitch).toHaveBeenCalledTimes(1);
    await resetInferenceConsentReceipts();
    expect(canReuseConsent()).toBe(true);
    for (const slot of settingsConsentSlots)
      expect(await f.grants.read(slot)).toBeNull();
    expect(f.legacyClear).toHaveBeenCalledTimes(2);
    // The registration analysis is off before its receipts are gone.
    expect(f.analysisSwitch.mock.calls).toEqual([[false], [false]]);
    // The overseas choice is a consent of its own, also when a step failed.
    expect(f.choose).not.toHaveBeenCalled();
    expect(f.analysisSwitch.mock.invocationCallOrder[0]).toBeLessThan(
      f.legacyClear.mock.invocationCallOrder[0]!,
    );
  } finally {
    f.connection.close();
  }
});

test('a durable tombstone failure is reported, blocks this process and still deletes every grant', async () => {
  const f = await fixture();
  try {
    f.fail();
    await expect(resetInferenceConsentReceipts()).rejects.toThrow(
      'Synthetic Keychain write failure',
    );
    expect(canReuseConsent()).toBe(false);
    // Native persistence failed: a separately recreated owner can still see the old state.
    for (const slot of settingsConsentSlots) {
      expect(await f.owners.get(slot)!.current()).toBeNull();
      expect(await f.create(slot).current()).not.toBeNull();
      expect(await f.grants.read(slot)).toBeNull();
    }
    expect(f.choose).not.toHaveBeenCalled();
    expect(f.legacyClear).toHaveBeenCalledTimes(1);
  } finally {
    f.connection.close();
  }
});

test('a synchronous owner failure still starts the other revocations and the cleanup', async () => {
  const f = await fixture();
  try {
    const conversation = f.owners.get('conversation')!;
    const voiceResponses = f.owners.get('voice-responses')!;
    const before = await conversation.current();
    const lastBefore = await voiceResponses.current();
    const firstWitness = conversation.witness(before!.generation);
    const lastWitness = voiceResponses.witness(lastBefore!.generation);
    const cleanup = jest.spyOn(f.grants, 'clear');
    const ownerError = new Error('Synthetic authority owner failure');
    jest.mocked(settingsConsentAuthority).mockImplementation(slot => {
      if (slot === 'calendar') throw ownerError;
      return f.owners.get(slot)!;
    });
    f.fail();

    const outcome = resetInferenceConsentReceipts().catch(
      (error: unknown) => error,
    );
    expect(firstWitness()).toBe(false);
    expect(lastWitness()).toBe(false);
    expect(await outcome).toBe(ownerError);
    expect(canReuseConsent()).toBe(false);
    expect(await conversation.current()).toBeNull();
    expect(await voiceResponses.current()).toBeNull();
    expect(await f.grants.read('voice-responses')).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(f.legacyClear).toHaveBeenCalledTimes(1);
  } finally {
    f.connection.close();
  }
});
