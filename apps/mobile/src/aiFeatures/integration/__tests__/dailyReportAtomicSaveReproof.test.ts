import {
  candidate,
  competing,
  runAtomicSaveRace,
} from '../testSupport/dailyReportAtomicSaveFixture';

// Keep every row the same width so Jest does not inject a done callback.
test.each([
  ['equivalent', 2, 2, candidate, null],
  // The terminal proof retries an unavailable sample before entering storage.
  // An equivalent current generation saves once; a changed deletion epoch never enters save.
  ['unavailable first proof', 2, 1, candidate, null],
  ['unavailable proof with deletion', 2, 0, null, null],
  ['included edit', 1, 1, null, null],
  ['unrelated deletion', 1, 1, null, null],
  ['repeated drift', 2, 2, candidate, null],
  ['repeated drift calendar', 2, 2, candidate, null],
  ['new included during reproof', 2, 2, null, null],
  ['competing head', 1, 1, competing, null],
  ['stop', 2, 1, null, 'cancelled'],
  ['read error', 2, 1, null, null],
  ['remote', 0, 0, null, 'consent_required'],
  ['remote equivalent', 2, 2, candidate, null],
  ['remote revoke during local proof', 2, 1, null, null],
  ['remote revoke during atomic save', 2, 2, null, 'cancelled'],
  ['refused', 0, 0, null, 'consent_required'],
  ['unchanged calendar', 2, 2, candidate, null],
  ['calendar drift', 2, 1, null, null],
  ['head during reproof', 2, 2, competing, null],
  ['edit during reproof', 2, 2, null, null],
  ['delete during reproof', 2, 2, null, null],
  ['second save error', 2, 2, null, 'persistence_failed'],
  ['selection during reproof', 2, 1, null, null],
  ['selection during save', 2, 2, null, 'cancelled'],
  ['selection after commit', 2, 2, candidate, 'cancelled'],
  ['stop after commit', 2, 2, candidate, 'cancelled'],
  ['no selection witness', 1, 1, null, null],
] as const)(
  'final atomic report proof: %s',
  async (
    scenario,
    expectedReads,
    expectedAttempts,
    expectedHead,
    failureCode: string | null,
  ) => {
    const attempt = await runAtomicSaveRace(scenario);
    const success = expectedHead === candidate;
    expect(attempt.outcome).toMatchObject(
      success && !failureCode
        ? { status: 'completed' }
        : {
            status: 'failed',
            code: failureCode ?? 'source_unconfirmed_after_dispatch',
          },
    );
    expect(attempt.dispatched).toHaveBeenCalledTimes(
      scenario === 'refused' ? 0 : 1,
    );
    expect(attempt.auth).toHaveBeenCalledTimes(
      scenario === 'refused' || scenario.startsWith('remote') ? 1 : 0,
    );
    expect(attempt.reads).toBe(expectedReads);
    expect(attempt.saveAttempts).toBe(expectedAttempts);
    expect(attempt.writes).toBe(
      Number(
        success ||
          scenario === 'selection during save' ||
          scenario === 'remote revoke during atomic save',
      ),
    );
    expect(attempt.heads).toEqual(
      expectedHead ? [{ active_run_id: expectedHead }] : [],
    );
    expect(attempt.row).toHaveLength(Number(success));
    expect(attempt.pendingStages).not.toHaveBeenCalled();
    if (success)
      expect(attempt.saved).toMatchObject({
        status: 'saved',
        runId: candidate,
      });
    if (attempt.outcome.status === 'completed') {
      expect(attempt.outcome.context.sourceSnapshot.mutationGeneration).toBe(
        scenario.startsWith('repeated drift') ? 2 : 1,
      );
      expect(Boolean(attempt.outcome.context.systemCalendar)).toBe(
        Boolean(attempt.native),
      );
      expect(attempt.saved).toMatchObject({
        status: 'saved',
        runId: candidate,
        context: attempt.outcome.context,
      });
    }
    expect(attempt.native?.listeners.size ?? 0).toBe(0);
  },
);
