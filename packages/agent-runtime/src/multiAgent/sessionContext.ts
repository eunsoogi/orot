import type { LanguageModelRequest } from '@orot/model-runtime';
import type { ExecutionConsentPort } from './contracts';
import { authorizeModelCall, type ModelAuthorizationResult } from './modelAuthorization';
import type { RuntimeContext } from './runtimeContext';

/** Reads the text for one request. Undefined when nothing may be sent now. */
export type SessionContextReader = () => Promise<string | undefined>;

/** Put the text right after the instructions, before any earlier turn. */
export function withSessionContextText(
  request: LanguageModelRequest,
  text: string,
): LanguageModelRequest {
  const first = request.messages.findIndex((message) => message.role !== 'system');
  const at = first < 0 ? request.messages.length : first;
  const prefix = request.conversationPrefix;
  return {
    ...request,
    messages: [
      ...request.messages.slice(0, at),
      { role: 'user', content: text },
      ...request.messages.slice(at),
    ],
    ...(prefix
      ? {
          conversationPrefix: {
            hasHistory: true,
            historyBlocks: 1 + (prefix.hasHistory ? (prefix.historyBlocks ?? 1) : 0),
          },
        }
      : {}),
  };
}

/** A request for the person's answer carries the text. A review, an attached
 * photo and a compact report have contents of their own. */
function reader<TResult>({ options, modelCallPurpose }: RuntimeContext<TResult>) {
  return !options.sessionContext ||
    modelCallPurpose === 'preview_review' ||
    options.photoInput ||
    options.execution.budget.contextProfile === 'analysis_8k'
    ? undefined
    : options.sessionContext;
}

/** A transient read for request planning; never part of a stored request identity. */
export async function readSessionContextForRequest<TResult>(context: RuntimeContext<TResult>) {
  return { text: context.signal.aborted ? undefined : await reader(context)?.() };
}

/** Ask for approval of the exact request that is sent, with the session's fixed
 * text in it. The text is read again for each request and is never part of the
 * journal or a checkpoint, so a deleted source leaves no copy there. If it went
 * while the approval was open, the request is approved again without it. */
export async function authorizeWithSessionContext<TResult>(
  context: RuntimeContext<TResult>,
  request: LanguageModelRequest,
  consent: ExecutionConsentPort,
  signal: AbortSignal,
  providerOwnedReport: boolean,
  captured?: { readonly text: string | undefined },
): Promise<{ request: LanguageModelRequest; grant: ModelAuthorizationResult }> {
  const { execution, provider } = context.options;
  const read = reader(context);
  const authorize = async (sent: LanguageModelRequest) => ({
    request: sent,
    grant: await authorizeModelCall(
      sent,
      execution,
      consent,
      signal,
      provider,
      providerOwnedReport,
    ),
  });
  const text = signal.aborted ? undefined : captured ? captured.text : await read?.();
  if (!text || (captured && (await read?.()) !== text)) return authorize(request);
  const approved = await authorize(withSessionContextText(request, text));
  return approved.grant.status !== 'authorized' || (await read?.()) === text
    ? approved
    : authorize(request);
}
