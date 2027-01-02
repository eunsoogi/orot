import { canonicalFixture } from '../testSupport/scopedDerivedCounterFixture';
import { outside } from '../testSupport/scopedMutationWitnessFixture';
import { createLiveSteeringMutationWitness } from '../liveSteeringMutationWitness';

describe('actual native control receipt for a live-only report', () => {
  const own = 'request-a';
  const run = 'run-a';
  const insert = (
    database: Awaited<ReturnType<typeof canonicalFixture>>['database'],
    requestId: string,
  ) =>
    database.execute(
      "INSERT INTO conversation_steering(request_id,run_id,id,sequence,text,status) VALUES (?,?,'steering-a',1,'synthetic','queued')",
      [requestId, run],
    );
  test.each([
    'no steering',
    'other request',
    'same request erased',
    'same request ABA',
  ])('%s', async mode => {
    const f = await canonicalFixture();
    const controller = new AbortController();
    const receipt = await createLiveSteeringMutationWitness(
      f.database,
      own,
      run,
      controller.signal,
    );
    try {
      expect(receipt).toBeDefined();
      if (mode !== 'no steering')
        await insert(f.database, mode === 'other request' ? 'request-b' : own);
      if (mode === 'same request ABA')
        await f.database.execute(
          'DELETE FROM conversation_steering WHERE request_id=? AND run_id=?',
          [own, run],
        );
      expect(await f.repository.delete('health_observation', outside.id)).toBe(
        true,
      );
      expect(
        (await f.database.execute('SELECT id FROM conversation_steering')).rows,
      ).toHaveLength(0);
      let current = false;
      await f.database.transaction(async tx => {
        current = await receipt!.current(tx);
      });
      expect(current).toBe(mode === 'no steering' || mode === 'other request');
    } finally {
      await receipt?.dispose();
      f.close();
    }
  });
  test('preexisting exact request steering cannot mint a bare control receipt', async () => {
    const f = await canonicalFixture();
    try {
      await insert(f.database, own);
      expect(
        await createLiveSteeringMutationWitness(
          f.database,
          own,
          run,
          new AbortController().signal,
        ),
      ).toBeUndefined();
    } finally {
      f.close();
    }
  });
});
