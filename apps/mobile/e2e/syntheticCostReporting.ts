import type { ApiHttpTransport } from '../src/providers/apiKey/apiKeyProviderTypes';

/** Placeholder scope that the synthetic transport also reports as its own. */
export const syntheticWorkspace = {
  organizationId: '12345678-1234-5678-1234-567812345678',
  workspaceId: 'wrkspc_layout_fixture',
};

/** Answers cost checks without a network: the first succeeds, the second fails and each
 * later one stays open, so one journey shows a verified cost, the failure beside it and
 * a check in progress. */
export function createSyntheticReportingTransport(): ApiHttpTransport {
  let costChecks = 0;
  return async request => {
    const { organizationId, workspaceId } = syntheticWorkspace;
    if (request.url.includes('/models?'))
      return {
        status: 200,
        json: { data: [], has_more: false },
        accountIdentity: { organizationId, workspaceId },
      };
    const cost = request.url.includes('/analytics/cost?');
    if (cost && ++costChecks > 1)
      return costChecks === 2
        ? { status: 503, json: {} }
        : new Promise<never>(() => {});
    const query = new URLSearchParams(request.url.split('?')[1]);
    const startingAt = query.get('starting_at');
    return {
      status: 200,
      accountIdentity: { organizationId },
      json: {
        data: [
          {
            group: { workspace_id: workspaceId, product: 'messages_api' },
            starting_at: startingAt,
            ending_at: query.get('ending_at'),
            ...(cost
              ? { cost: { amount: '1234567.000000', currency: 'USD' } }
              : { usage: { total_tokens: 321, requests: 4 } }),
          },
        ],
        has_more: false,
        next_page: null,
        data_refreshed_at: startingAt,
      },
    };
  };
}
