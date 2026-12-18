import { observeHealthImportDiagnostics } from '../healthImportDiagnostic';
import { healthKitSample } from '../commonObservations/testSupport';
import { page } from '../commonObservations/testSupport/sync';
import { stepsFixture } from '../testSupport/ordinaryAnchorRecoveryFixture';

const initialRejection = () =>
  Object.assign(new Error('Synthetic native decode failure'), {
    code: 'INVALID_CURSOR',
  });
const samples = (number: number) =>
  Array.from({ length: 200 }, (_, index) =>
    healthKitSample('steps', { id: 'synthetic-page-' + number + '-' + index }),
  );

test('ordinary recovery completes a long series of full native pages without resetting the old anchor mid-replay', async () => {
  const fixture = await stepsFixture();
  let pages = 0;
  fixture.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
    expect(await fixture.repository.getSyncCheckpoint(fixture.old.key)).toEqual(
      fixture.old,
    );
    if (cursor === fixture.old.value) throw initialRejection();
    pages += 1;
    return pages <= 7
      ? page({
          cursor: 'page-' + pages,
          hasMore: true,
          addedSamples: samples(pages),
        })
      : page({ cursor: 'page-7' });
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({ status: 'complete' });
    expect(pages).toBe(8);
    expect(await fixture.repository.list('health_observation')).toHaveLength(
      1400,
    );
    expect(await fixture.repository.getSyncCheckpoint(fixture.old.key)).toEqual(
      {
        key: fixture.old.key,
        value: 'page-7',
        updatedAt: fixture.now(),
      },
    );
  } finally {
    fixture.sqlite.close();
  }
});

test('the replay identifies a nonconsecutive cursor loop before redispatch or duplicate commit', async () => {
  const fixture = await stepsFixture();
  const diagnostics = jest.fn();
  const unsubscribe = observeHealthImportDiagnostics(diagnostics);
  let pages = 0;
  fixture.native.querySampleChanges.mockImplementation(async ({ cursor }) => {
    if (cursor === fixture.old.value) throw initialRejection();
    pages += 1;
    if (pages > 3) throw new Error('Unexpected additional native request');
    const number = pages === 2 ? 2 : 1;
    return page({
      cursor: 'page-' + number,
      hasMore: true,
      addedSamples: samples(number),
    });
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({ status: 'retryable' });
    expect(pages).toBe(3);
    expect(diagnostics).toHaveBeenCalledWith('anchor_recovery_stalled');
    expect(await fixture.repository.getSyncCheckpoint(fixture.old.key)).toEqual(
      fixture.old,
    );
    expect(await fixture.repository.list('health_observation')).toHaveLength(
      400,
    );
  } finally {
    unsubscribe();
    fixture.sqlite.close();
  }
});
