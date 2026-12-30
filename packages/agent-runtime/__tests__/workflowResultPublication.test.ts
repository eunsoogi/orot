import { createEuropePmcEvidenceSearchTool, runMultiAgentWorkflow } from '../src';
import {
  makeProvider,
  publication,
  reference,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';

test.each(['current', 'revoked-during-publication', 'stopped-during-publication'] as const)(
  'publishes an answer that has arrived unless the person stops it (%s)',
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
    const controller = new AbortController();
    const publish = jest.fn(async () => {
      if (mode === 'revoked-during-publication') current = false;
      if (mode === 'stopped-during-publication') {
        controller.abort();
        return 'unavailable' as const;
      }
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
    const result = await runMultiAgentWorkflow(
      options,
      { signal: controller.signal },
      { publishValidatedResult: publish },
    );
    expect(result.status).toBe(mode === 'stopped-during-publication' ? 'cancelled' : 'result');
    expect(approve).toHaveBeenCalledTimes(1);
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
  },
);
