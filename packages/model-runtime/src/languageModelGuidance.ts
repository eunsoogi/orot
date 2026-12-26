import type { LanguageModelProvider, LanguageModelRequest } from './contracts';
import type { ProcessingDeclaration } from './processing';

/** Optional wire guidance. None of these change a feature's access to data or tools. */
export interface LanguageModelGuidance {
  /** This wire can keep instructions and authorized tools ahead of Conversation history. */
  readonly orderedConversationPrefix?: true;
  /** Keep declarations while explicitly forbidding calls when only the budget ran out. */
  readonly toolChoiceNone?: true;
  /** Some adapters also expose the original diagnostic read-status categories. */
  readonly reportsCacheReadStatus?: true;
  /** This adapter can carry integer minimum guidance on native tool inputs. */
  readonly nativeToolIntegerMinimum?: true;
  /** Tool serializer understands tagged Visit periods and query-field guidance. */
  readonly nativeVisitToolGuidance?: true;
  /** Exposes private JSON prefixes and cancels the active request on iterator return.
   * Order is requested, never assumed. A prompt can carry the schema instead of a wire field. */
  readonly orderedStructuredStream?: true;
  /** Prefer the shorter ordinary dialogue and optional layout guidance on fresh sends. */
  readonly compactConversationPrompt?: true;
  /** Serializer can compact app-proven health rows while retaining source identity. */
  readonly canonicalHealthPrompt?: true;
  /** Retain the conservative compact estimate when staging remote report continuations. */
  readonly analysisContinuationContext?: 'compact';
  /** External report output uses a wire default or an account-model declared maximum. */
  readonly providerDefaultReportOutput?: true | 'declared-maximum';
  /** The account catalog publishes a separate input maximum, not an input/output sum. */
  readonly providerReportInputWindow?: 'catalog-input';
}

/** Adapter declarations that describe the wire and processing boundary only. */
export interface LanguageModelDeclarations extends LanguageModelGuidance, ProcessingDeclaration {
  /** Window tokens one Conversation turn needs beside its saved history: instructions,
   * tools, response format, this turn's evidence and the reply. Saved history is
   * summarized before it grows into this room. Omitted means no declared need. */
  readonly conversationTurnReserveTokens?: number;
}

/** A disabled or missing stream must keep its ordinary completion path.
 * `structuredOutputStreaming: false` only hides partial output from display;
 * an ordered stream can still feed the private early-stop decision. */
export function canStreamOrderedResult(provider?: LanguageModelProvider): boolean {
  const capabilities = provider?.capabilities;
  return Boolean(
    capabilities?.orderedStructuredStream &&
    capabilities.streaming &&
    capabilities.toolCalling &&
    typeof provider?.stream === 'function',
  );
}

/** Trust the selected adapter's explicit declaration, not a remote processing flag or model text.
 * The native tool bridge (including private cloud) retains its app request maximum. */
export function supportsProviderDefaultReportOutput(provider: LanguageModelProvider): boolean {
  const { capabilities } = provider;
  return (
    (capabilities.providerDefaultReportOutput === true ||
      capabilities.providerDefaultReportOutput === 'declared-maximum') &&
    capabilities.processing !== 'on-device' &&
    capabilities.nativeVisitToolGuidance !== true &&
    capabilities.requestControls?.includes('maxOutputTokens') === true
  );
}

/** Model catalog limits are provider facts, not an app output policy. */
export function declaredPositiveReportMaximum(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? { reportOutputMaximum: value }
    : {};
}

type ExternalReportOutputFailure = {
  readonly errorCode: 'credential_unavailable' | 'provider_catalog_refresh_required';
};
export type ExternalReportOutputControls =
  Pick<LanguageModelRequest, 'maxOutputTokens'> | ExternalReportOutputFailure;
export type ExternalReportOutputRequest =
  { readonly request: LanguageModelRequest } | ExternalReportOutputFailure;

/** Mandatory wire output values come only from the current account/model. */
export function externalReportOutputControls(
  provider: LanguageModelProvider,
  modelId: string,
): ExternalReportOutputControls {
  if (provider.capabilities.providerDefaultReportOutput !== 'declared-maximum') return {};
  const maximum = provider.reportOutputMaximum?.(modelId);
  if (maximum === null) return { errorCode: 'credential_unavailable' };
  const { reportOutputMaximum } = declaredPositiveReportMaximum(maximum);
  return reportOutputMaximum === undefined
    ? { errorCode: 'provider_catalog_refresh_required' }
    : { maxOutputTokens: reportOutputMaximum };
}

/** Resolve before the exact request is authorized and journaled. */
export function externalReportOutputRequest(
  provider: LanguageModelProvider,
  modelId: string,
  request: LanguageModelRequest,
): ExternalReportOutputRequest {
  if (!supportsProviderDefaultReportOutput(provider)) return { request };
  const controls = externalReportOutputControls(provider, modelId);
  if ('errorCode' in controls) return controls;
  if (controls.maxOutputTokens !== undefined) return { request: { ...request, ...controls } };
  if (request.maxOutputTokens === undefined) return { request };
  const result = { ...request };
  Reflect.deleteProperty(result, 'maxOutputTokens');
  return { request: result };
}
