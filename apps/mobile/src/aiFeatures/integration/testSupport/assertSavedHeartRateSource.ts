import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createArchivedCitationService } from '../archivedCitationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { restoreColdConversationRegistry } from '../restoreColdConversationRegistry';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import type { actualSendRetentionFixture } from './actualSendRetentionFixture';

type Fixture = Awaited<ReturnType<typeof actualSendRetentionFixture>>;

export async function assertSavedHeartRateSource(
  f: Fixture['f'],
  provided: Fixture['data'],
  answer: string,
  workouts?: string[],
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const signal = new AbortController().signal;
  const data = {
    ...provided,
    repository: createLocalHealthEvidenceRepository(f.database),
    loadStaleArtifacts: createLocalEvidenceData(f.database).loadStaleArtifacts,
  };
  const id = workouts ? 'retained-workout-turn' : 'typed-answer';
  const saved = await f.storage.read(id);
  expect(saved?.answer).toContain(answer);
  const turn = await restoreConversationArtifact({
    storage: f.storage,
    id,
    registry,
    data,
    signal,
  });
  expect(turn?.answer).toContain(answer);
  expect(turn?.citations).toHaveLength(1);
  const source = await registry.readSource(turn!.citations[0]!, signal);
  expect(source.status).toBe('available');
  const archive = createArchivedCitationService(async () => data);
  const opened = await archive.resolve(
    {
      sessionId: 'session',
      sessionVersion: (await f.storage.activeSessionVersion('session'))!,
      turnId: id,
      createdAt: saved!.createdAt,
    },
    0,
    signal,
  );
  if (opened?.kind !== 'detail')
    throw new Error('Expected an archived citation.');
  const original = await archive.read(opened.owner, opened.reference, signal);
  expect(original).toMatchObject({ status: 'available' });
  if (workouts) {
    // A historical citation only attests to the stored workout rows.
    // It cannot validate the original native aggregate for cold execution.
    await expect(
      restoreColdConversationRegistry({
        sources: saved!.sources,
        snapshot: registry.snapshot(),
        signal,
        data,
      }),
    ).rejects.toThrow('Cold source changed or is unavailable.');
    expect(turn?.sourceStatus).toBe('unknown');
    if (
      source.status !== 'available' ||
      source.document.sourceKind !== 'personal_record'
    )
      throw new Error('Missing saved workout dependencies.');
    expect(original).toMatchObject({ document: source.document });
    expect(source.document.records.map(row => row.record.id).sort()).toEqual(
      [...workouts].sort(),
    );
  }
  expect(await f.storage.read(id)).toEqual(saved);
}
