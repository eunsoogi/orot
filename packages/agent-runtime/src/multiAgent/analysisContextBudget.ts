import type { MultiAgentExecutionIdentity } from './contracts';
import {
  supportsProviderDefaultReportOutput,
  type LanguageModelMessage,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { utf8ByteLength } from './protocol';

export const ANALYSIS_CONTEXT_TOKENS = 8192;
export const ANALYSIS_RESPONSE_RESERVE = 1024;
const ENVELOPE_RESERVE = 256;
const MESSAGE_RESERVE = 12;

/** Shared admission estimate, not a model tokenizer. ASCII word runs get at most
 * two characters per estimated token; punctuation and other scripts use UTF-8
 * byte cost. Leave slack for provider framing and reserve output before sending.
 * Native providers remain authoritative if the actual encoding still overflows. */
export function estimatedTextTokens(text: string): number {
  let tokens = 0;
  let end = 0;
  for (const match of text.matchAll(/[A-Za-z0-9]+/g)) {
    tokens += utf8ByteLength(text.slice(end, match.index));
    tokens += Math.ceil(match[0].length / 2);
    end = match.index + match[0].length;
  }
  return tokens + utf8ByteLength(text.slice(end));
}

function estimatedJsonTokens(value: unknown): number {
  return estimatedTextTokens(JSON.stringify(value) ?? '');
}

/** Transport JSON escaping is not part of the model-visible content. Charge
 * decoded prompt text once, and JSON only where the message carries structure. */
function messageTokens(message: LanguageModelMessage): number {
  if (message.role === 'tool')
    return estimatedTextTokens(message.toolCallId) + estimatedJsonTokens(message.result);
  const content =
    typeof message.content === 'string'
      ? estimatedTextTokens(message.content)
      : message.content.reduce(
          (total, part) =>
            total +
            (part.type === 'text' ? estimatedTextTokens(part.text) : estimatedJsonTokens(part)),
          0,
        );
  return content + (message.role === 'assistant' ? estimatedJsonTokens(message.toolCalls) : 0);
}

/** Shared per-message estimate: body text, any structured parts, and a fixed
 * per-message reserve. Applies no window, envelope, or output reserve, so a
 * caller can charge only the messages it owns, such as conversation history. */
export function estimatedMessagesTokens(messages: readonly LanguageModelMessage[]): number {
  return messages.reduce((total, message) => total + MESSAGE_RESERVE + messageTokens(message), 0);
}

/** The selected model and adapter can each narrow analysis capacity. Omitted
 * hints do not select a compact prompt. Never widen an explicit smaller cap. */
export function analysisContextWindow(provider?: number, selected?: number): number | undefined {
  if (provider === undefined && selected === undefined) return;
  const adapter = provider ?? ANALYSIS_CONTEXT_TOKENS;
  const option = selected ?? ANALYSIS_CONTEXT_TOKENS;
  if (
    !Number.isSafeInteger(adapter) ||
    adapter <= 0 ||
    !Number.isSafeInteger(option) ||
    option <= 0
  )
    return;
  return Math.min(ANALYSIS_CONTEXT_TOKENS, adapter, option);
}

/** Charge the whole current request again, including assistant calls and tool
 * results in continuation history. Never trim evidence, tools, or schema here. */
export function fitsAnalysisContext(
  request: LanguageModelRequest,
  contextWindowTokens = ANALYSIS_CONTEXT_TOKENS,
  selectedWindowTokens = ANALYSIS_CONTEXT_TOKENS,
): boolean {
  const window = analysisContextWindow(contextWindowTokens, selectedWindowTokens);
  return window !== undefined && fitsAnalysisWindow(request, window);
}

/** Native planning is distinct from dispatch. Apply only the exact selected
 * model/adapter limits, whether local or remote. With no declared capacity,
 * the adapter decides real overflow. */
export function fitsRoutedAnalysisContext(
  request: LanguageModelRequest,
  _remoteProcessing: boolean,
  adapterWindow?: number,
  selectedWindow?: number,
): boolean {
  if (analysisOutputReserve(request) === undefined) return false;
  const windows = [adapterWindow, selectedWindow].filter(
    (window): window is number => window !== undefined,
  );
  return (
    windows.length === 0 ||
    (windows.every((window) => Number.isSafeInteger(window) && window > 0) &&
      fitsAnalysisWindow(request, Math.min(...windows)))
  );
}

/** The selected transport can declare separate input and output limits. This
 * branch is reached only by an app-owned report stage for the exact account
 * model. The required wire output maximum is not input. The provider still
 * decides real overflow (including stricter older-model behavior). */
export function fitsProviderReportInput(
  request: LanguageModelRequest,
  provider: LanguageModelProvider,
  modelId: string,
  selectedWindow?: number,
  requireExactOutput = false,
): boolean | undefined {
  if (
    provider.capabilities.providerReportInputWindow !== 'catalog-input' ||
    !supportsProviderDefaultReportOutput(provider)
  )
    return;
  const maximum = provider.reportOutputMaximum?.(modelId);
  if (
    typeof maximum !== 'number' ||
    !Number.isSafeInteger(maximum) ||
    maximum <= 0 ||
    (requireExactOutput && request.maxOutputTokens !== maximum)
  )
    return;

  const windows = [provider.capabilities.contextWindowTokens, selectedWindow].filter(
    (window): window is number => window !== undefined,
  );
  if (!windows.length) return true;
  if (!windows.every((window) => Number.isSafeInteger(window) && window > 0)) return false;
  const { messages, ...contract } = request;
  Reflect.deleteProperty(contract, 'maxOutputTokens');
  return estimatedMessagesTokens(messages) + estimatedJsonTokens(contract) <= Math.min(...windows);
}

function analysisOutputReserve(request: LanguageModelRequest): number | undefined {
  const configured = request.maxOutputTokens ?? ANALYSIS_RESPONSE_RESERVE;
  if (!Number.isSafeInteger(configured) || configured <= 0) return undefined;
  return Math.max(ANALYSIS_RESPONSE_RESERVE, configured);
}

function fitsAnalysisWindow(request: LanguageModelRequest, window: number): boolean {
  const reserve = analysisOutputReserve(request);
  if (reserve === undefined) return false;
  return estimatedRequestInputTokens(request) + ENVELOPE_RESERVE + reserve <= window;
}

/** A conservative estimate of the whole request, before any answer-room
 * policy. No evidence, tool declarations, response schema, or message is cut. */
export function estimatedRequestInputTokens(request: LanguageModelRequest): number {
  const messages = estimatedMessagesTokens(request.messages);
  const contract = { ...request };
  Reflect.deleteProperty(contract, 'messages');
  return messages + estimatedJsonTokens(contract);
}

/** A local estimate refused this request before the next outbound provider call. */
export class AnalysisContextBudgetError extends Error {
  constructor() {
    super('The analysis request exceeds its context budget.');
  }
}

/** Use measured context admission for any validated analysis execution that declares it. */
export function nativeAnalysisWindow(
  execution: MultiAgentExecutionIdentity,
  providerWindowTokens = ANALYSIS_CONTEXT_TOKENS,
): number | undefined {
  const { contextWindowTokens, contextProfile, nativeContextAdmission } = execution.budget;
  if (
    contextProfile !== 'analysis_8k' ||
    nativeContextAdmission !== true ||
    contextWindowTokens === undefined
  )
    return undefined;
  return analysisContextWindow(providerWindowTokens, contextWindowTokens);
}
