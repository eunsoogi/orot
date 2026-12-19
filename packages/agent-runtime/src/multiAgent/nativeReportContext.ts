import type { LanguageModelProvider, LanguageModelRequest } from '@orot/model-runtime';
import type { MultiAgentExecutionIdentity } from './contracts';

export type NativeReportContext = (
  | { readonly route: 'on-device'; readonly measuredWindow?: number }
  | { readonly route: 'private-cloud-compute' }
) & {
  readonly capabilities: LanguageModelProvider['capabilities'];
  readonly providerId: string;
  readonly modelId: string;
};
type Binding = NativeReportContext & {
  readonly operationRunId: string;
  readonly recipient: string;
};
const selectedReports = new WeakMap<MultiAgentExecutionIdentity, Binding>();

/** App-owned live report metadata. Never restore this from a request, a
 * checkpoint, model output, or a user's free-form text. This grants no data
 * access: the request still goes through the same evidence and consent fences. */
export function bindNativeReportContext(
  execution: MultiAgentExecutionIdentity,
  context: NativeReportContext,
): void {
  if (
    execution.remoteProcessing !== (context.route === 'private-cloud-compute') ||
    execution.providerId !== context.providerId ||
    execution.modelId !== context.modelId
  )
    return;
  selectedReports.set(execution, {
    ...context,
    operationRunId: execution.operationRunId,
    recipient: execution.recipient,
  });
}

export function nativeReportContext(
  provider: LanguageModelProvider | undefined,
  execution: MultiAgentExecutionIdentity,
): NativeReportContext | undefined {
  const binding = selectedReports.get(execution);
  if (
    !binding ||
    provider?.id !== binding.providerId ||
    provider.capabilities !== binding.capabilities ||
    execution.operationRunId !== binding.operationRunId ||
    execution.providerId !== binding.providerId ||
    execution.modelId !== binding.modelId ||
    execution.recipient !== binding.recipient ||
    execution.remoteProcessing !== (binding.route === 'private-cloud-compute') ||
    provider.capabilities.processing !== (execution.remoteProcessing ? 'remote' : 'on-device')
  )
    return;
  return binding;
}

/** Shape the actual payload before evidence reproof, journaling and consent. */
export function nativeReportRequest(
  provider: LanguageModelProvider,
  execution: MultiAgentExecutionIdentity,
  request: LanguageModelRequest,
): LanguageModelRequest {
  if (request.maxOutputTokens === undefined || !nativeReportContext(provider, execution))
    return request;
  const sdkDefault = { ...request };
  Reflect.deleteProperty(sdkDefault, 'maxOutputTokens');
  return sdkDefault;
}
