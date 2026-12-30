import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { connectApiKey } from '../apiKeyConnection';
export {
  query,
  citation,
  citedReply as searchReply,
} from './syntheticAnthropicSearchFixture';
import { syntheticAnthropicModel, syntheticApiHttp } from './syntheticApiHttp';
import type { ApiHttpResponse } from '../apiKeyProviderTypes';

export const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
export const key = 'synthetic-one-key';
export const workspace = 'wrkspc_default';
const organization = '12345678-1234-5678-1234-567812345678';
const identity = { organizationId: organization, workspaceId: workspace };
export const modelId = 'claude-synthetic';
export const row = syntheticAnthropicModel(modelId, {
  max_input_tokens: 8192,
  max_tokens: 2048,
  capabilities: {
    image_input: { supported: true },
    server_tools: { web_search: { supported: true } },
  },
});
const models: ApiHttpResponse = {
  status: 200,
  accountIdentity: identity,
  json: { data: [row], has_more: false },
};
/** Scripted organization connection discovery reused by mounted account tests. */
export function workspaceConnectionReplies(
  scoped: boolean,
  declaredMaximum: number | null = 2048,
): ApiHttpResponse[] {
  const inventory = {
    ...models,
    json: {
      data: [{ ...row, max_tokens: declaredMaximum ?? undefined }],
      has_more: false,
    },
  };
  return scoped
    ? [
        {
          status: 400,
          json: {
            error: {
              type: 'invalid_request_error',
              message:
                'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use.',
            },
          },
        },
        {
          status: 200,
          accountIdentity: { organizationId: organization },
          json: {
            data: [
              {
                type: 'workspace',
                id: workspace,
                name: 'Default',
                archived_at: null,
                user_profile_id: null,
              },
            ],
            has_more: false,
          },
        },
        inventory,
      ]
    : [inventory];
}

export async function connected(
  scoped: boolean,
  declaredMaximum: number | null = 2048,
) {
  const store = createApiKeyCredentialStore(descriptor);
  const replies = workspaceConnectionReplies(scoped, declaredMaximum);
  const connection = syntheticApiHttp(...replies);
  expect(
    await connectApiKey(store, key, { transport: connection.transport }),
  ).toEqual({
    status: 'connected',
    modelCount: 1,
  });
  const credential = (await store.consentCredential())!;
  expect(credential.anthropicWorkspace).toEqual(scoped ? identity : undefined);
  const model = descriptor.wire.parseModels(replies.at(-1)!.json, true)!
    .models[0]!;
  return { store, credential, model };
}
