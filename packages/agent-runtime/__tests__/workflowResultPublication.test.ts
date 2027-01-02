import {
  createEuropePmcEvidenceSearchTool,
  runMultiAgentWorkflow,
  type EvidenceReference,
  type LiveResultAuthority,
} from '../src';
import {
  makeProvider,
  publication,
  reference,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';

test.each([
  'current',
  'record-change',
  'revoked-before-publication',
  'revoked-during-publication',
  'stopped-during-publication',
  'revoked-after-commit',
] as const)(
  'publishes the checked answer under the live terminal consent, not record freshness (%s)',
  async (mode) => {
    const f = makeProvider([scriptedOutputs()[2]!]);
    let latestPublication = publication;
    const search = jest.fn(async () => ({
      status: 'available' as const,
      publications: [latestPublication],
    }));
    const tool = createEuropePmcEvidenceSearchTool({
      service: { search },
      consent: { authorize: async () => 'authorized' },
    });
    const standard = workflowOptions(f.provider, tool);
    const approve = jest.fn(async () => 'authorized' as const);
    let current = true;
    const controller = new AbortController();
    const listeners = new Set<() => void>();
    const revoke = () => {
      current = false;
      listeners.forEach((listener) => listener());
    };
    let committed = false;
    let authorityAfter: LiveResultAuthority | undefined;
    const publish = jest.fn(
      async (
        result: { value: { summary: string }; citations: readonly EvidenceReference[] },
        authority: LiveResultAuthority,
      ) => {
        authorityAfter = authority;
        expect(authority.isCurrent()).toBe(true);
        expect(result.citations).toEqual([reference]);
        const invalidated = jest.fn();
        authority.subscribe(invalidated);
        if (mode === 'record-change')
          latestPublication = { ...publication, updatedDate: '2026-11-01' };
        if (mode === 'revoked-during-publication') {
          revoke();
          expect(invalidated).toHaveBeenCalledTimes(1);
          expect(authority.isCurrent()).toBe(false);
          return 'consent_required' as const;
        }
        if (mode === 'stopped-during-publication') {
          controller.abort();
          expect(authority.isCurrent()).toBe(false);
          return 'unavailable' as const;
        }
        expect(authority.isCurrent()).toBe(true);
        committed = true;
        if (mode === 'revoked-after-commit') revoke();
        return 'published' as const;
      },
    );
    const options = {
      ...standard,
      task: {
        ...standard.task,
        validateResult: (...args: Parameters<typeof standard.task.validateResult>) => {
          const result = standard.task.validateResult(...args);
          if (mode === 'revoked-before-publication') revoke();
          return result;
        },
      },
      initialEvidence: {
        items: [{ ...reference, content: 'Synthetic current result context.' }],
        coverage: [
          {
            sourceKind: 'external_medical' as const,
            searchedSourceIds: [reference.sourceId],
            resultLimit: 1,
            returnedCount: 1,
            gaps: [],
            truncated: false,
          },
        ],
        conflicts: [],
      },
      tools: [],
      consent: {
        authorize: approve,
        isAuthorizationCurrent: () => current,
        subscribeAuthorizationInvalidation: (_request: unknown, listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    };
    const result = await runMultiAgentWorkflow(
      options,
      { signal: controller.signal },
      { publishValidatedResult: publish },
    );
    const denied = mode === 'revoked-before-publication' || mode === 'revoked-during-publication';
    expect(result.status).toBe(
      denied ? 'consent_required' : mode === 'stopped-during-publication' ? 'cancelled' : 'result',
    );
    expect(approve).toHaveBeenCalledTimes(1);
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(mode === 'revoked-before-publication' ? 0 : 1);
    expect(committed).toBe(!denied && mode !== 'stopped-during-publication');
    expect(search).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    if (authorityAfter) expect(authorityAfter.isCurrent()).toBe(false);
  },
);
