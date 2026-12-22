import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createResearchArtifactDiscovery } from '../researchArtifactDiscovery';
import { saveQuestionOnResearch } from '../testSupport/savedQuestionOnResearch';

/** A saved question on a research result reads that result once while it is
 * restored; opening the source re-checks it, and a removed result cannot be
 * opened. */
test('a saved question citing a research result is shown without reading it and is checked only when opened', async () => {
  await withMigratedDatabase(async db => {
    const { research, data, records, prepared, questionId, signal } =
      await saveQuestionOnResearch(db.database);
    const reads = jest.spyOn(research, 'read');
    data.researchArtifactDiscovery = async () =>
      createResearchArtifactDiscovery(research);
    const registry = new LocalEvidenceReferenceRegistry();
    const restored = await loadSavedVisitQuestionState({
      appointmentId: prepared.appointment.id,
      records,
      registry,
      sourceReader: data.repository,
      data,
    });
    expect(restored.status).toBe('ready');
    expect(reads).not.toHaveBeenCalled();
    const link = restored.questions[0]!.generatedArtifactContext![0]!;
    expect((await registry.readSource(link, signal)).status).toBe('available');
    expect(reads).toHaveBeenCalled();
    const kept = await records.get('visit_question', questionId);
    await research.remove(1);
    expect((await registry.readSource(link, signal)).status).not.toBe(
      'available',
    );
    expect(await records.get('visit_question', questionId)).toEqual(kept);
  });
});
