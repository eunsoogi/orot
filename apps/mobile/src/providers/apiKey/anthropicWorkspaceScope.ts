import type {
  ApiHttpRequest,
  ApiKeyProviderDescriptor,
  ApiKeyWireFormat,
  AnthropicWorkspaceScope,
} from './apiKeyProviderTypes';
import { isRecord } from './wireJson';

export function isAnthropicWorkspaceId(value: unknown): value is string {
  return typeof value === 'string' && /^wrkspc_[A-Za-z0-9_-]+$/.test(value);
}

export function isAnthropicOrganizationId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
  );
}

export function validAnthropicWorkspaceScope(
  value: unknown,
): value is AnthropicWorkspaceScope {
  return (
    isRecord(value) &&
    isAnthropicOrganizationId(value.organizationId) &&
    isAnthropicWorkspaceId(value.workspaceId)
  );
}

/** The only inference workspace header binder. All credential-bound wire builders
 * use it; Admin API requests deliberately never pass through this descriptor. */
export function scopedApiKeyDescriptor(
  descriptor: ApiKeyProviderDescriptor,
  workspaceId: string | undefined,
): ApiKeyProviderDescriptor {
  if (descriptor.id !== 'anthropic-api' || !workspaceId) return descriptor;
  if (!isAnthropicWorkspaceId(workspaceId))
    throw new Error('API workspace unavailable');
  const bind = (request: ApiHttpRequest): ApiHttpRequest => ({
    ...request,
    headers: { ...request.headers, 'anthropic-workspace-id': workspaceId },
  });
  const wire = descriptor.wire;
  const { reportModelRequest, photoRequest, search, stream } = wire;
  const scoped: ApiKeyWireFormat = {
    ...wire,
    modelsRequest: (...args) => bind(wire.modelsRequest(...args)),
    generateRequest: (...args) => bind(wire.generateRequest(...args)),
    ...(reportModelRequest && {
      reportModelRequest: (...args: Parameters<typeof reportModelRequest>) =>
        bind(reportModelRequest(...args)),
    }),
    ...(photoRequest && {
      photoRequest: (...args: Parameters<typeof photoRequest>) =>
        bind(photoRequest(...args)),
    }),
    ...(search && {
      search: {
        ...search,
        request: (...args: Parameters<typeof search.request>) =>
          bind(search.request(...args)),
      },
    }),
    ...(stream && {
      stream: {
        ...stream,
        request: (...args: Parameters<typeof stream.request>) =>
          bind(stream.request(...args)),
      },
    }),
  };
  return { ...descriptor, wire: scoped };
}
