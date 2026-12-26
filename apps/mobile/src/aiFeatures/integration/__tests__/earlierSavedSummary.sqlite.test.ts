import '../../../../test-support/mocks/unlockedDevice';
// Summaries can no longer be made, so these rows stand for ones saved earlier.
// All records are synthetic and stay in a host SQLite database.
import { createAiFeatureServices } from '../featureServices';
import {
  apple,
  consent,
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';
import {
  healthContextFixture,
  signal,
} from '../testSupport/healthContextPersistenceFixture';

test('an earlier saved summary is listed and reopens with its source, without a model or a write', async () => {
  const f = await healthContextFixture();
  try {
    await f.storage.append({
      ...f.saved,
      analysis: { ...f.saved.analysis, omittedUnsupportedContent: true },
    });
    const rows = async () =>
      JSON.stringify(
        (await f.database.execute('SELECT * FROM symptom_summary_runs')).rows,
      );
    const stored = await rows();
    expect(stored).toContain(f.saved.id);
    const loadAppleOption = jest.fn(async () => apple);
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption,
      },
      loadLocalData: async () => ({
        ...localData([]).data,
        readHealthContext: f.read,
      }),
      summaryStorage: async () => f.storage,
    });

    expect(await services.summaryHistory!.list()).toMatchObject([
      { id: f.saved.id, modelName: f.saved.modelName },
    ]);
    const reopened = await services.summaryHistory!.read(f.saved.id);
    expect(reopened).toMatchObject({
      presentation: 'symptom_summary',
      omittedUnsupportedContent: true,
      savedSummary: { status: 'saved', id: f.saved.id, sourceChanged: false },
      hypotheses: [{ summary: f.saved.analysis.hypotheses[0]!.summary }],
    });
    const source = await services.readSource(
      reopened!.hypotheses[0]!.supportingEvidence[0]!,
      signal,
    );
    expect(source.status).toBe('available');
    expect(loadAppleOption).not.toHaveBeenCalled();
    // Nothing on the services can make a new standalone summary or possibility.
    expect(services).not.toHaveProperty('summarizeSymptoms');
    expect(services).not.toHaveProperty('generateDiseaseHypotheses');
    expect(await rows()).toBe(stored);
  } finally {
    f.close();
  }
});
