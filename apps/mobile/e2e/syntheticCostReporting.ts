import type { ApiHttpTransport } from '../src/providers/apiKey/apiKeyProviderTypes';

/** Placeholder scope that the synthetic transport also reports as its own. */
export const syntheticWorkspace = {
  organizationId: '12345678-1234-5678-1234-567812345678',
  workspaceId: 'wrkspc_layout_fixture',
};

/** Answers cost checks without a network: the first succeeds and each later one fails,
 * so one journey shows a verified cost and then the failure beside it. */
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
    if (cost && ++costChecks > 1) return { status: 503, json: {} };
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
