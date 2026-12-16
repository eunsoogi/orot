import type { EvidenceReference } from '@orot/agent-runtime';
import type { DiseaseHypothesisRunOutcome } from '../../../diseaseHypotheses/types';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { openMigratedMemoryDatabase } from '../../../../test-support/withMigratedDatabase';
import { providerFailure } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { publicMedicalQueryConsent } from '../../../agent/execution/publicMedicalQueryConsent';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { diseasePublicContextTaskForBudget } from '../diseaseTaskWithPublicContext';
import { prepareDiseaseSharedTools } from '../diseaseSharedTools';
import { createSelectedExternalEvidence } from '../selectedExternalEvidence';
import { createResearchInputTracker } from '../researchInputTracker';
import { localData } from '../testSupport/featureServiceFixtures';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { toolsFor } from '../featureServiceExecution';

function fixture(
  mode: 'none' | 'web' | 'both',
  settingsOnly = true,
  storage?: ReturnType<typeof createResearchArtifactStorage>,
) {
  const web = publicEvidenceFixture();
  const grants = new Set<string>();
  if (mode !== 'none') grants.add('public_web_search');
  if (mode === 'both') grants.add('public_medical_search');
  const approval = (request: Parameters<typeof web.authorize>[0]) =>
    !request.signal.aborted && grants.has(request.consentScope?.purpose ?? '');
  const consent = {
    authorize: web.authorize.mockImplementation(async request =>
      approval(request) ? 'authorized' : 'renewal_required',
    ),
    isAuthorizationCurrent: approval,
  };
  if (settingsOnly) markSettingsOnlyExecutionConsent(consent);
  const literature = {
    search: jest.fn(async () => ({ status: 'empty' as const })),
  };
  const data = {
    ...localData([]).data,
    ...(storage ? { openResearchArtifactStorage: async () => storage } : {}),
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const external = createSelectedExternalEvidence({
    selected: web.selected,
    consent,
    literature,
    literatureConsent: publicMedicalQueryConsent(consent),
    requireAbstract: true,
    recoverUnavailable: true,
    ...(storage
      ? { loadData: async () => data, originFeature: 'disease_hypotheses' }
      : {}),
  });
  const prepare = () =>
    prepareDiseaseSharedTools({
      // The production wiring supplies its diagnostic feature token; tool
      // admission intentionally depends only on request facts.
      feature: 'conversation',
      selected: web.selected,
      consent,
      external,
      data,
      registry,
      researchInputs: createResearchInputTracker(registry, data),
      runId: 'synthetic-disease-run',
      signal: web.controller.signal,
    });
  return { ...web, data, registry, external, prepare, literature, grants };
}

test('uses canonical local declarations and leaves overrides on the compact task only', async () => {
  const f = fixture('none');
  const actual = await f.prepare();
  const canonical = toolsFor(undefined, f.data, f.registry, 6, true, 'rag');
  expect(actual.tools.map(tool => tool.id)).toEqual(
    canonical.map(tool => tool.id),
  );
  for (const shared of canonical) {
    const offer = actual.tools.find(tool => tool.id === shared.id)!;
    expect(offer).toMatchObject({
      description: shared.description,
      inputSchema: shared.inputSchema,
      execution: shared.execution,
    });
    expect(offer.parseInput?.({ query: 'synthetic checkup' })).toEqual(
      shared.parseInput?.({ query: 'synthetic checkup' }),
    );
  }
  expect(actual.offer.offers(appDataReads.documents)).toBe(true);
  expect(actual.offer.offered).not.toContain(
    conversationToolIds.currentStatement,
  );
  expect(
    actual.tools.some(tool => tool.sourceKind === 'external_medical'),
  ).toBe(false);
  const task = diseasePublicContextTaskForBudget({
    contextProfile: 'analysis_8k',
  });
  expect(
    'nativeToolDescriptions' in task &&
      Object.keys(task.nativeToolDescriptions ?? {}),
  ).toEqual([
    appDataReads.health,
    appDataReads.personal,
    appDataReads.memory,
    appDataReads.documents,
    appDataReads.generated,
    appDataReads.conversation,
    appDataReads.research,
    appDataReads.personalSource,
    appDataReads.memorySource,
  ]);
  expect(f.search).not.toHaveBeenCalled();
  expect(f.literature.search).not.toHaveBeenCalled();
});

test('keeps separately approved tools after a failed preflight, while revocation sends nothing', async () => {
  const f = fixture('both');
  f.search.mockResolvedValueOnce(
    providerFailure({
      code: 'provider_unavailable',
      message: 'Synthetic temporary failure',
      retryable: true,
    }),
  );
  const actual = await f.prepare();
  expect(actual.publicSearch.status).toBe('unavailable');
  expect(actual.initialEvidence.items).toEqual([]);
  expect(actual.initialEvidence.coverage[0]?.gaps).not.toHaveLength(0);
  const expected = f.external.tools;
  for (const tool of expected)
    expect(actual.tools.find(candidate => candidate.id === tool.id)).toBe(tool);
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.literature.search).not.toHaveBeenCalled();
  expect(
    f.authorize.mock.calls.map(([request]) => [
      request.recipient,
      request.consentScope?.purpose,
    ]),
  ).toEqual(
    expect.arrayContaining([
      ['Europe PMC', 'public_medical_search'],
      [expect.stringContaining(f.selected.recipient), 'public_web_search'],
    ]),
  );
  f.grants.clear();
  for (const tool of expected)
    await expect(tool.search(f.request)).resolves.toMatchObject({
      status: 'consent_required',
    });
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.literature.search).not.toHaveBeenCalled();
});

test.each([true, false])(
  'without a proven grant no other recipient is offered (settings port: %s)',
  async settingsOnly => {
    const f = fixture('web', settingsOnly);
    const actual = await f.prepare();
    expect(actual.tools.map(tool => tool.id)).not.toContain(
      conversationToolIds.literature,
    );
    expect(f.literature.search).not.toHaveBeenCalled();
    if (settingsOnly) {
      expect(actual.offer.offers(conversationToolIds.web)).toBe(true);
      expect(f.search).toHaveBeenCalledTimes(1);
    } else {
      expect(actual.offer.offers(conversationToolIds.web)).toBe(false);
      expect(f.authorize).not.toHaveBeenCalled();
      expect(f.search).not.toHaveBeenCalled();
    }
  },
);

/** The real adapter issues the follow-up reference; arbitrary copy is never proof. */
test('suppresses a stale failure notice only after a visible and run-valid public result', async () => {
  const db = await openMigratedMemoryDatabase();
  try {
    const storage = createResearchArtifactStorage(db.database);
    const f = fixture('web', true, storage);
    f.search.mockResolvedValueOnce(
      providerFailure({
        code: 'provider_unavailable',
        message: 'Synthetic preflight failure',
        retryable: true,
      }),
    );
    const actual = await f.prepare();
    const web = actual.tools.find(tool => tool.id === conversationToolIds.web)!;
    const followed = await web.search(f.request);
    if ('status' in followed || !followed.items[0])
      throw Error('Synthetic follow-up must return a validated public source.');
    const webCitation = referenceOnly(followed.items[0]);
    const saved = (await storage.search('synthetic guideline', null, 10)).items;
    expect(saved).toHaveLength(1);
    expect(saved[0]?.originFeature).toBe('disease_hypotheses');
    const visible = (
      citations: readonly EvidenceReference[],
    ): DiseaseHypothesisRunOutcome => ({
      status: 'workflow',
      result: {
        status: 'result',
        value: {
          hypotheses: [
            {
              title: '검사 결과 검토',
              summary: '이용 가능한 기록을 검토했어요.',
              uncertainty: '현재 경과는 확인되지 않았어요.',
              missingData: [],
              supportingEvidence: [...citations],
              contraryEvidence: [],
            },
          ],
        },
        citations: [...citations],
        coverage: [],
        checkpoint: {} as never,
      },
    });
    const uncited = visible([]);
    if (uncited.status !== 'workflow') throw Error('Expected fixture result.');
    const legacy = { ...uncited, result: { ...uncited.result } };
    Reflect.deleteProperty(legacy.result, 'citations');
    const malformed = { ...uncited, result: { ...uncited.result } };
    Reflect.set(malformed.result, 'citations', [null, webCitation.sourceId]);
    const invented = visible([
      { ...webCitation, evidenceRevision: 'invented' },
    ]);
    const published = visible([webCitation]);
    expect(actual.annotate(uncited)).not.toEqual(uncited);
    expect(actual.annotate(legacy)).not.toEqual(legacy);
    expect(actual.annotate(malformed)).not.toEqual(malformed);
    expect(actual.annotate(invented)).not.toEqual(invented);
    expect(actual.annotate(published)).toBe(published);
  } finally {
    db.close();
  }
});
