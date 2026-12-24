import { createEuropePmcEvidenceSearchTool, runMultiAgentWorkflow } from '../src';
import {
  makeProvider,
  publication,
  reference,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';

test.each(['current', 'revoked-during-publication', 'revoked-after-commit'] as const)(
  'publishes only with the final consumed model grant still live (%s)',
  async (mode) => {
    const f = makeProvider([scriptedOutputs()[2]!]);
    const tool = createEuropePmcEvidenceSearchTool({
      service: {
        search: jest.fn(async () => ({
          status: 'available' as const,
          publications: [publication],
        })),
      },
      consent: { authorize: async () => 'authorized' },
    });
    const standard = workflowOptions(f.provider, tool);
    const approve = jest.fn(async () => 'authorized' as const);
    let current = true;
    const committed = jest.fn();
    let retained: { isCurrent(): boolean } | undefined;
    const publish = jest.fn(async (_value: unknown, authority: { isCurrent(): boolean }) => {
      expect(authority.isCurrent()).toBe(true);
      retained = authority;
      if (mode === 'revoked-during-publication') current = false;
      if (!authority.isCurrent()) return 'consent_required' as const;
      committed();
      if (mode === 'revoked-after-commit') current = false;
      return 'published' as const;
    });
    const options = {
      ...standard,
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
        subscribeAuthorizationInvalidation: () => () => {},
      },
    };
    const result = await runMultiAgentWorkflow(options, {}, { publishValidatedResult: publish });
    expect(result.status).toBe(mode === 'current' ? 'result' : 'consent_required');
    expect(approve).toHaveBeenCalledTimes(1);
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(retained?.isCurrent()).toBe(false);
    expect(committed).toHaveBeenCalledTimes(mode === 'revoked-during-publication' ? 0 : 1);
  },
);

test.each(['unchanged', 'source-changed', 'grant-revoked'] as const)(
  'publication re-proves after the existing prerequisite and never writes stale data (%s)',
  async (mode) => {
    const f = makeProvider([scriptedOutputs()[2]!]);
    const tool = createEuropePmcEvidenceSearchTool({
      service: {
        search: jest.fn(async () => ({
          status: 'available' as const,
          publications: [publication],
        })),
      },
      consent: { authorize: async () => 'authorized' },
    });
    const standard = workflowOptions(f.provider, tool);
    let sourceCurrent = true;
    let grantCurrent = true;
    let awaited = false;
    const finalChecks = jest.fn();
    const prepare = jest.fn(async (authority: { isCurrent(): boolean }) => {
      expect(authority.isCurrent()).toBe(true);
      await Promise.resolve();
      if (mode === 'source-changed') sourceCurrent = false;
      if (mode === 'grant-revoked') grantCurrent = false;
      awaited = true;
      return true;
    });
    const publish = jest.fn(async (_: unknown, authority: { isCurrent(): boolean }) => {
      expect(awaited).toBe(true);
      expect(authority.isCurrent()).toBe(true);
      return 'published' as const;
    });
    const options = {
      ...standard,
      initialEvidence: {
        items: [{ ...reference, content: 'Synthetic source for publication.' }],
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
        authorize: async () => 'authorized' as const,
        isAuthorizationCurrent: () => grantCurrent,
        subscribeAuthorizationInvalidation: () => () => {},
      },
      revalidateEvidence: async (
        _references: readonly unknown[],
        _signal: AbortSignal,
        boundary?: 'publication',
      ) => {
        if (boundary === 'publication') {
          expect(awaited).toBe(true);
          finalChecks();
        }
        return sourceCurrent;
      },
    };
    const result = await runMultiAgentWorkflow(
      options,
      {},
      { prepareValidatedPublication: prepare, publishValidatedResult: publish },
    );
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(finalChecks).toHaveBeenCalledTimes(mode === 'grant-revoked' ? 0 : 1);
    expect(publish).toHaveBeenCalledTimes(mode === 'unchanged' ? 1 : 0);
    expect(result.status).toBe(
      mode === 'unchanged'
        ? 'result'
        : mode === 'source-changed'
          ? 'stale_evidence'
          : 'consent_required',
    );
    expect(f.generate).toHaveBeenCalledTimes(1);
  },
);
