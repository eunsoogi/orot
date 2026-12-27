import { act } from '@testing-library/react-native';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import type { HealthObservation } from '@orot/domain';
import type { createRecordRepository } from '@orot/storage';
import type {
  HealthPatternReadOwner,
  ComparableHealthPattern,
} from '../healthPatternScreenTypes';

export async function expectDensePatternSourceProof(
  activeOwner: HealthPatternReadOwner,
  sleepResult: ComparableHealthPattern,
  repository: ReturnType<typeof createRecordRepository>,
  segments: number,
  episodes: readonly unknown[],
  setProtection: (available: boolean) => void,
) {
  const live = () => true;
  const signal = new AbortController().signal;
  const members = new Set<string>();
  let original: HealthObservation | undefined;
  for (const reference of sleepResult.references) {
    const read = await activeOwner.readSource(
      sleepResult,
      reference,
      live,
      signal,
    );
    if (
      read.status !== 'available' ||
      read.document.sourceKind !== 'personal_record'
    )
      throw Error('Missing exact source group: ' + read.status);
    expect(read.document.records).toHaveLength(segments);
    for (const member of read.document.records) members.add(member.record.id);
    const last = read.document.records.at(-1);
    if (last?.kind === 'health_observation') original ??= last.record;
  }
  expect(members.size).toBe(episodes.length * segments);
  if (!original) throw Error('Missing member to invalidate');
  const readFirst = (current = live) =>
    activeOwner.readSource(
      sleepResult,
      sleepResult.references[0]!,
      current,
      signal,
    );
  if (segments > 1) {
    // An observation in another domain is not a contributing sleep record.
    await repository.put('health_observation', {
      ...original,
      id: 'unrelated-measurement',
      concept: 'body_mass',
      observationKind: 'measurement',
      value: { kind: 'quantity', amount: 75, unit: 'kg' },
    });
    await expect(readFirst()).resolves.toMatchObject({ status: 'available' });
    await repository.put('health_observation', {
      ...original,
      value: { kind: 'text', text: '4' },
    });
    await expect(readFirst()).resolves.toMatchObject({ status: 'changed' });
    await repository.put('health_observation', original);
    await expect(readFirst()).resolves.toMatchObject({ status: 'available' });

    // Same time and stage leaves the union duration unchanged. The source
    // still changes because its exact contributing membership has grown.
    const inserted = 'new-member-in-existing-episode';
    const insert = () =>
      repository.put('health_observation', {
        ...original,
        id: inserted,
        provenance: { ...original.provenance, sourceRecordIds: [inserted] },
      });
    await expectHeldSleepProof(readFirst, insert, () =>
      repository.delete('health_observation', inserted),
    );
    await expectHeldSleepDelivery(
      readFirst,
      insert,
      () => repository.delete('health_observation', inserted),
      setProtection,
      ['membership', 'route'],
    );
    await insert();
    await expect(readFirst()).resolves.toMatchObject({ status: 'changed' });
    await repository.delete('health_observation', inserted);
    await expect(readFirst()).resolves.toMatchObject({ status: 'available' });
  }
  await repository.delete('health_observation', original.id);
  await expect(readFirst()).resolves.toMatchObject({
    status: segments > 1 ? 'changed' : 'missing',
  });
  if (segments > 1) {
    await repository.put('health_observation', original);
    await expectHeldSleepDelivery(
      readFirst,
      async () => {},
      async () => {},
      setProtection,
      ['protection'],
    );
  }
}

async function expectHeldSleepProof(
  open: () => ReturnType<HealthPatternReadOwner['readSource']>,
  insert: () => Promise<unknown>,
  cleanup: () => Promise<unknown>,
) {
  const proto = LocalEvidenceReferenceRegistry.prototype;
  const validate = proto.revalidateEvidence;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let checks = 0;
  const hold = jest
    .spyOn(proto, 'revalidateEvidence')
    .mockImplementation(async function (
      this: LocalEvidenceReferenceRegistry,
      ...args
    ) {
      const valid = await validate.apply(this, args);
      if (++checks === 2) {
        // The source document has already opened. Pause the registry's final
        // validator after it has verified the now-stale set of raw members.
        expect(valid).toBe(true);
        entered.resolve();
        await release.promise;
      }
      return valid;
    });
  try {
    const reading = open();
    await Promise.race([
      entered.promise,
      reading.then(() => {
        throw Error('Source settled without exercising final validation.');
      }),
    ]);
    await insert();
    release.resolve();
    await expect(reading).resolves.toMatchObject({ status: 'changed' });
  } finally {
    release.resolve();
    hold.mockRestore();
    await cleanup();
  }
  await expect(open()).resolves.toMatchObject({ status: 'available' });
}

async function expectHeldSleepDelivery(
  open: (
    current: () => boolean,
  ) => ReturnType<HealthPatternReadOwner['readSource']>,
  insert: () => Promise<unknown>,
  cleanup: () => Promise<unknown>,
  setProtection: (available: boolean) => void,
  losses: readonly ('membership' | 'route' | 'protection')[],
) {
  const proto = LocalEvidenceReferenceRegistry.prototype;
  const read = proto.readSource;
  for (const loss of losses) {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const hold = jest
      .spyOn(proto, 'readSource')
      .mockImplementationOnce(async function (
        this: LocalEvidenceReferenceRegistry,
        ...args
      ) {
        const value = await read.apply(this, args);
        expect(value.status).toBe('available');
        entered.resolve();
        await release.promise;
        return value;
      });
    let owns = true;
    try {
      const reading = open(() => owns);
      await Promise.race([
        entered.promise,
        reading.then(() => {
          throw Error('Source settled without exercising final delivery.');
        }),
      ]);
      await act(async () => {
        if (loss === 'membership') await insert();
        else if (loss === 'route') owns = false;
        else setProtection(false);
        release.resolve();
        // Only a real membership change may be described as one.
        await expect(reading).resolves.toEqual({
          status: loss === 'membership' ? 'changed' : 'unavailable',
        });
      });
    } finally {
      release.resolve();
      hold.mockRestore();
      if (loss === 'membership') await cleanup();
    }
  }
  await expect(open(() => true)).resolves.toMatchObject({
    status: losses.includes('protection') ? 'unavailable' : 'available',
  });
}
