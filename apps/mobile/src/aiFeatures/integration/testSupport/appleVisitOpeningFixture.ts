import type { LanguageModelRequest } from '@orot/model-runtime';
import { createVisitHealthContext } from '../../../agent/visitQuestions/healthContext';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';

export function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => {
    open = resolve;
  });
  return { wait, open };
}
/** Exposes the production-generated tools without providing real stored records. */
export function visitServices(
  consent: Parameters<typeof createAiFeatureServices>[0],
) {
  // Real local data advertises an artifact catalog. Its lookup stays uncalled
  // here because the mock native reply requests only local record evidence.
  const data = Object.assign(localData([]).data, {
    conversationArtifactDiscovery: jest.fn(),
  });
  return createAiFeatureServices(consent, { loadLocalData: async () => data });
}

export function buildAppleVisitHealthContext() {
  const readPeriod = jest.fn(async () => {
    throw new Error('No protected period read was requested.');
  });
  const { tool: healthContextTool } = createVisitHealthContext(
    readPeriod,
    new Map(),
  );
  return { healthContextTool, readPeriod };
}

export function expectAppleVisitNativeTools(request: LanguageModelRequest) {
  const payload = serializeAppleRequest(request);
  expect(payload.toolNames).toContain('artifact-personal-source');
  expect(
    payload.nativeTools.find(tool => tool.name === 'local-health-context')
      ?.parameters,
  ).toMatchObject({
    kind: 'object',
    properties: expect.arrayContaining([
      expect.objectContaining({
        name: 'days',
        optional: true,
        schema: { kind: 'integer', minimum: 1 },
      }),
    ]),
  });
  expect(payload.toolNames).toContain('visit-question-personal-record-search');
}

export function appleVisitFinalResult(question: string, evidenceId: string) {
  return JSON.stringify({
    type: 'result',
    value: {
      status: 'suggestions',
      questions: [
        {
          kind: 'confirmed_fact',
          questionText: question,
          rationale: '최근 수면 기록의 변화를 의료진과 확인할 수 있어요.',
          priority: 'routine',
          evidenceIds: [evidenceId],
        },
      ],
    },
    citations: [evidenceId],
  });
}
