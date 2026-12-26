import { periodContributorFixture } from '../testSupport/periodContributorFixture';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import { listInvalidatedHealthPeriods } from '../healthPeriodDependencies';
import { assertHealthPeriodCurrent } from '../testSupport/healthPeriodCurrent';
import { assertPeriodNotRemoved } from '../conversationPeriodRemoval';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { setupVisitQuestionPeriods } from '../visitQuestionPeriods';

// The stored row, not a display read: display revalidation is #3138's.
const savedTurn = async (
  f: Awaited<ReturnType<typeof periodContributorFixture>>,
) =>
  Number(
    (
      await f.database.execute(
        "SELECT COUNT(*) AS n FROM conversation_artifacts WHERE id = 'turn'",
      )
    ).rows[0]?.n,
  );

const savedResearch = async (
  f: Awaited<ReturnType<typeof periodContributorFixture>>,
) =>
  Number(
    (
      await f.database.execute(
        'SELECT COUNT(*) AS n FROM research_artifacts WHERE id = 1',
      )
    ).rows[0]?.n,
  );

const scenarios = [
  ['blood_glucose', 'measurements'],
  ['body_temperature', 'measurements'],
  ['workout_duration', 'activity'],
] as const;
test.each(scenarios)(
  'deleting %s keeps saved results but fences the exact period for new saves',
  async (concept, topic) => {
    const f = await periodContributorFixture(concept, topic);
    try {
      expect(f.report.quantities).toHaveLength(1);
      await f.repository.delete('health_observation', 'candidate');
      // Saved results only aggregated the row: they stay as saved.
      expect(await f.summary.read('saved')).not.toBeNull();
      expect(await savedTurn(f)).toBe(1);
      expect(await savedResearch(f)).toBe(1);
      // Tool snapshots reused by a new generation are still fenced.
      expect(await f.conversation.readToolTurns('session')).toEqual([]);
      // Saved Visit dependencies are no longer fenced as removed.
      expect(await listInvalidatedHealthPeriods(f.database)).toEqual([]);
      await expect(
        assertHealthPeriodCurrent(f.database, f.source),
      ).rejects.toThrow();
    } finally {
      f.close();
    }
  },
);

test.each(['move', 'stale', 'logical', 'memory logical'] as const)(
  '%s of a period contributor keeps saved results but fences new saves',
  async event => {
    const f = await periodContributorFixture('blood_glucose', 'measurements');
    try {
      if (event === 'move')
        await f.repository.put('health_observation', {
          ...f.candidate,
          effectiveAt: '2026-09-01T00:00:00Z',
        });
      else if (event === 'stale')
        await f.database.execute(
          'INSERT INTO transcript_artifact_staleness(transcript_id,artifact_kind,artifact_id,superseded_segment_id,current_segment_id,invalidated_at) VALUES (?,?,?,?,?,?)',
          [
            't',
            'health_observation',
            'candidate',
            'old',
            'new',
            '2026-10-06T00:00:00Z',
          ],
        );
      else
        await f.database.execute(
          `INSERT INTO ${event === 'logical' ? 'source_deletion_tombstones' : 'agent_memory_removed_sources'}(source_id) VALUES (?)`,
          ['candidate'],
        );
      expect(await savedTurn(f)).toBe(1);
      expect(await savedResearch(f)).toBe(1);
      expect(await f.conversation.readToolTurns('session')).toEqual([]);
      if (event === 'logical' || event === 'memory logical') {
        expect(await f.summary.read('saved')).not.toBeNull();
        // Saved Visit dependencies are no longer fenced as removed.
        expect(await listInvalidatedHealthPeriods(f.database)).toEqual([]);
        await expect(
          assertPeriodNotRemoved(f.database, f.source),
        ).rejects.toThrow('removed');
      }
    } finally {
      f.close();
    }
  },
);

test('workouts starting before a measurement window still fence the heart-rate context for new saves', async () => {
  const f = await periodContributorFixture(
    'workout_duration',
    'measurements',
    true,
  );
  try {
    const before = JSON.stringify(f.report.quantities);
    await f.repository.delete('health_observation', 'candidate');
    expect(
      JSON.stringify((await f.read(f.window, ['measurements'])).quantities),
    ).not.toBe(before);
    expect(await f.summary.read('saved')).not.toBeNull();
    expect(await savedTurn(f)).toBe(1);
    // Saved Visit dependencies are no longer fenced as removed.
    expect(await listInvalidatedHealthPeriods(f.database)).toEqual([]);
  } finally {
    f.close();
  }
});

test("reopening an existing schema drops an earlier build's period triggers and keeps saved results", async () => {
  const f = await periodContributorFixture('blood_glucose', 'measurements');
  try {
    const retired = [
      'conversation_period_removed_health_observations',
      'research_period_stale_health_observations_insert',
      'summary_parent_period_added_health_observations',
      'summary_period_deleted_health_observations',
      'visit_question_period_deleted_health_observations',
    ];
    const kept = 'tool_period_health_observations_delete';
    await f.database.execute(`DROP TRIGGER ${kept}`);
    for (const name of [...retired, kept])
      await f.database.execute(
        `CREATE TRIGGER ${name} AFTER DELETE ON health_observations BEGIN SELECT 'obsolete-period-policy'; END`,
      );
    await f.database.transaction(setupConversationArtifactSchema);
    await createSymptomSummaryStorage(f.database).list();
    await setupVisitQuestionPeriods(f.database);
    const sql = async (name: string) =>
      (
        await f.database.execute(
          'SELECT sql FROM sqlite_master WHERE type=? AND name=?',
          ['trigger', name],
        )
      ).rows[0]?.sql;
    for (const name of retired) expect(await sql(name)).toBeUndefined();
    expect(await sql(kept)).not.toContain('obsolete-period-policy');
    expect(await sql(kept)).toContain('observationKind');
    await f.repository.delete('health_observation', 'candidate');
    expect(await f.summary.read('saved')).not.toBeNull();
    expect(await savedTurn(f)).toBe(1);
    expect(await savedResearch(f)).toBe(1);
    expect(await f.conversation.readToolTurns('session')).toEqual([]);
    // Saved Visit dependencies are no longer fenced as removed.
    expect(await listInvalidatedHealthPeriods(f.database)).toEqual([]);
  } finally {
    f.close();
  }
});

test('an existing logical marker rejects a freshly captured period in a new session, independently of generation fencing', async () => {
  const f = await periodContributorFixture('blood_glucose', 'measurements');
  try {
    await f.database.execute(
      'INSERT INTO source_deletion_tombstones(source_id) VALUES (?)',
      ['candidate'],
    );
    const current = await f.read(f.window, ['measurements']);
    expect(await f.repository.get('health_observation', 'candidate')).toEqual(
      f.candidate,
    );
    // First refusal: the marked row is out of the statistics while it is still
    // stored, so the earlier period is refused even with the new generation.
    await expect(
      assertHealthPeriodCurrent(f.database, {
        ...f.source,
        deletionGeneration: current.deletionGeneration,
      }),
    ).rejects.toThrow('The cited health period changed.');
    // Second refusal: a period read after the mark passes that check, and the
    // save still refuses it because of the mark alone.
    const revision = healthContextRevision(f.source.scope, current);
    const fresh = {
      ...f.source,
      reference: {
        ...f.source.reference,
        sourceRevision: revision,
        evidenceRevision: revision,
      },
      revision,
      deletionGeneration: current.deletionGeneration,
    };
    await expect(
      assertHealthPeriodCurrent(f.database, fresh),
    ).resolves.toBeUndefined();
    await f.conversation.createSession(
      'fresh',
      await f.conversation.currentGeneration(),
    );
    await expect(
      f.conversation.append({
        id: 'late',
        sessionId: 'fresh',
        createdAt: '2026-10-06T00:00:00.000Z',
        providerId: 'synthetic',
        modelId: 'synthetic',
        status: 'complete',
        question: 'Synthetic',
        answer: 'Synthetic',
        sources: [fresh],
      }),
    ).rejects.toThrow('period source was removed');
  } finally {
    f.close();
  }
});

test('exact-case workout context guards do not turn an uppercase unrelated concept into an interval contributor', async () => {
  const f = await periodContributorFixture('blood_glucose', 'measurements');
  try {
    await f.repository.put('health_observation', {
      ...f.candidate,
      id: 'other',
      concept: 'WORKOUT_DURATION',
      observationKind: 'other',
      effectiveAt: '2026-09-30T23:00:00Z',
      endedAt: '2026-10-02T00:00:00Z',
    });
    await f.repository.delete('health_observation', 'other');
    expect(await savedTurn(f)).toBe(1);
    expect(await f.summary.read('saved')).not.toBeNull();
  } finally {
    f.close();
  }
});
