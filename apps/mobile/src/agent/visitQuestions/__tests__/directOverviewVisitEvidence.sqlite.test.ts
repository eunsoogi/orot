import { prepareVisitQuestionContext } from '../evidenceService';
import { createBoundedVisitQuestionChunkBuilder } from '../boundedEvidenceChunks';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import {
  syntheticCheckupDocument,
  saveSyntheticDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { runVisitQuestionWorkflow } from '../workflow';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { makeProvider, selectedOption } from '../testSupport/workflowFixtures';
import { suggestionOutput } from '../testSupport/responseCorrectionFixtures';
import { now } from '../testSupport/persistenceFixtures';
test.each(['qualified', 'stale', 'cancelled'] as const)(
  'direct Overview prepares the actual canonical health period before asking the provider: %s',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture('sleep');
    const controller = new AbortController();
    try {
      const tool = f.prepared.overviewHealthContextTool!;
      expect(tool).toBeDefined();
      const read = jest.fn(
        async (request: Parameters<typeof tool.search>[0]) => {
          expect(request.allowedScope.sourceKinds).toEqual(['personal_record']);
          if (mode === 'cancelled') controller.abort();
          return tool.search(request);
        },
      );
      const ranked = jest.fn(async () => {
        throw new Error('Do not replace canonical period with ranked search');
      });
      const prove = jest.fn(
        (...args: Parameters<typeof f.prepared.revalidateEvidence>) =>
          mode === 'stale'
            ? Promise.resolve(false)
            : f.prepared.revalidateEvidence(...args),
      );
      const { provider, requests } = makeProvider(
        [
          suggestionOutput(
            '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?',
          ),
        ],
        request => {
          expect(read).toHaveBeenCalledTimes(1);
          expect(prove).toHaveBeenCalled();
          expect(request.tools?.map(offered => offered.name)).toContain(
            'local-personal-records',
          );
          expect(request.toolChoice).not.toBe('required');
          expect(JSON.stringify(request.messages)).toContain('evidence-1');
        },
      );
      const { selection, option } = selectedOption(provider, 'on-device');
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: {
          ...f.prepared,
          overviewHealthContextTool: { ...tool, search: read },
          searchEvidence: ranked,
          revalidateEvidence: prove,
        },
        selection,
        providerOptions: [option],
        confirmConsent,
        directOverview: true,
        signal: controller.signal,
        request: '진료 질문을 만들어 주세요.',
      });
      const expectedStatus = {
        qualified: 'ready',
        stale: 'refresh_required',
        cancelled: 'cancelled',
      }[mode];
      expect(read).toHaveBeenCalledTimes(1);
      expect(ranked).not.toHaveBeenCalled();
      expect(result.status).toBe(expectedStatus);
      expect(requests).toHaveLength(mode === 'qualified' ? 1 : 0);
      expect(confirmConsent).not.toHaveBeenCalled();
      expect(await f.records.list('visit_question')).toEqual([]);
      if (result.status === 'ready') {
        expect(result.questions[0]?.citations[0]?.locator).toMatchObject({
          kind: 'health_context_period',
          topic: 'sleep',
        });
      }
    } finally {
      f.close();
      jest.useRealTimers();
    }
  },
);
test.each([
  'document only',
  'out of window',
  'record arrives during empty read',
  'period refused',
  'remote decline',
] as const)(
  'same selected stock workflow owns remaining evidence: %s',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture('sleep');
    try {
      const remote = mode === 'remote decline';
      const doc = mode === 'document only' || mode === 'period refused';
      if (!remote)
        await f.records.delete('health_observation', f.observation.id);
      if (doc) {
        await saveSyntheticDocument(
          f.database,
          syntheticCheckupDocument(),
          '2026-07-03T00:00:00+09:00',
        );
      } else if (mode === 'out of window') {
        await f.records.put(
          'health_observation',
          healthObservation(
            'older-record',
            'heart_rate',
            '2026-07-03T03:00:00Z',
          ),
        );
      }
      const localData = createLocalEvidenceData(f.database);
      const prepared = await prepareVisitQuestionContext({
        now,
        maxEvidenceItems: 9,
        repository: f.records,
        queryService: {
          queryNextConfirmedCalendarAppointment: async () => ({
            status: 'available',
            appointment: f.prepared.appointment,
          }),
          searchMemory: async () => ({
            status: 'available',
            hits: [],
            limit: 3,
          }),
        },
        rag: {
          index: async () => {},
          search: async (_q, chunks) =>
            chunks.map(chunk => ({
              chunk,
              score: 1,
              lexicalRank: 1,
              vectorRank: 1,
            })),
        },
        buildChunks: createBoundedVisitQuestionChunkBuilder(
          async () => localData,
        ),
        readHealthContext: f.read,
        resolveHealthContextWindow: localData.resolveHealthContextWindow,
        currentTime: () => now,
      });
      if (prepared.status !== 'ready')
        throw new Error('Synthetic Visit preparation failed');
      const tool = prepared.overviewHealthContextTool!;
      const read = jest.fn(
        async (request: Parameters<typeof tool.search>[0]) => {
          if (mode === 'period refused')
            throw new Error('synthetic setup unavailable');
          const result = await tool.search(request);
          if (mode === 'record arrives during empty read') {
            expect('items' in result && result.items).toEqual([]);
            await f.records.put(
              'health_observation',
              healthObservation(
                'new-record',
                'heart_rate',
                '2026-10-01T03:00:00Z',
              ),
            );
          }
          return result;
        },
      );
      const search = jest.fn(prepared.searchEvidence);
      const { provider, requests } = makeProvider(
        [
          JSON.stringify({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'remaining-local-source',
                name: doc
                  ? 'local-medical-documents'
                  : 'local-personal-records',
                arguments: { query: doc ? '콜레스테롤' : '심박수 기록' },
              },
            ],
          }),
          suggestionOutput('검사 결과를 다음 진료에서 어떻게 확인할까요?'),
        ],
        request => {
          expect(request.tools?.map(offered => offered.name)).toContain(
            'local-personal-records',
          );
        },
      );
      const { selection, option } = selectedOption(
        provider,
        remote ? 'selected-context-remote' : 'on-device',
      );
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: {
          ...prepared,
          searchEvidence: search,
          overviewHealthContextTool: { ...tool, search: read },
        },
        selection,
        providerOptions: [option],
        directOverview: true,
        confirmConsent,
        ...(remote ? { recipient: 'synthetic-remote-recipient' } : {}),
      });
      expect(await f.records.list('visit_question')).toEqual([]);
      expect(read).toHaveBeenCalledTimes(1);
      if (remote || mode === 'document only' || mode === 'out of window') {
        expect(search).not.toHaveBeenCalled();
        expect(requests).toHaveLength(0);
        expect(confirmConsent).toHaveBeenCalledTimes(remote ? 1 : 0);
        expect(result).toMatchObject(
          remote
            ? { status: 'consent_required' }
            : { status: 'no_evidence', emptyScope: 'recent_local_health' },
        );
      } else {
        expect(search).toHaveBeenCalledTimes(1);
        expect(requests.length).toBeGreaterThanOrEqual(2);
        expect(JSON.stringify(requests[1]?.messages)).toContain('evidence-1');
        expect(confirmConsent).not.toHaveBeenCalled();
        expect(result.status).toBe('ready');
        if (result.status === 'ready')
          expect(result.questions[0]?.citations[0]?.locator).toMatchObject({
            kind: doc ? 'document_range' : 'structured_record',
          });
      }
    } finally {
      f.close();
      jest.useRealTimers();
    }
  },
);
