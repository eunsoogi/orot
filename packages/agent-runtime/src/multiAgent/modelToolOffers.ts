import { closedNativeScoutTool } from './closedNativeScout';
import { parseJsonOutput } from './protocol';
import { filterToolHistory } from './nativeToolMessages';
import type { LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { MultiAgentWorkflowOptions } from './contracts';

/** The last scout system message advertises selectable tools too. This
 * reconstruction is transient; only the final wire enters the journal. */
const scouts = new WeakMap<
  LanguageModelRequest,
  {
    names: readonly string[];
    render: (names: readonly string[]) => string;
    format?: (names: readonly string[]) => LanguageModelRequest['responseFormat'];
  }
>();

export function bindModelToolOfferMessage(
  request: LanguageModelRequest,
  names: readonly string[],
  render: (names: readonly string[]) => string,
  format?: (names: readonly string[]) => LanguageModelRequest['responseFormat'],
): void {
  scouts.set(request, { names, render, format });
}

// A live reply retains the exact offer-time grant without persisting it or
// letting a new grant resurrect a revoked callback's original authorization.
const liveScoutGrants = new WeakMap<LanguageModelResponse, () => boolean>();
export function bindLiveScoutGrant(response: LanguageModelResponse, current: () => boolean) {
  liveScoutGrants.set(response, current);
}
export function readLiveScoutGrant(response: LanguageModelResponse) {
  return liveScoutGrants.get(response);
}

/** Only narrow external reads already present. Dispatch retains its own
 * real query authorizer. A witness loss during model approval cancels this
 * exact wire rather than rewriting payload or journal identity. */
export function modelRequestWithoutScoutInventory(request: LanguageModelRequest) {
  return scouts.has(request) ? request.messages.slice(0, -1) : request.messages;
}

export async function prepareModelToolOffers<T>(
  options: MultiAgentWorkflowOptions<T>,
  request: LanguageModelRequest,
  signal: AbortSignal,
): Promise<
  | {
      request: LanguageModelRequest;
      current?: () => boolean;
      accepts?: (response: LanguageModelResponse) => Promise<boolean>;
      /** Whether a scout answer, which has no tool call, picks an external read. */
      picksExternal: (response: LanguageModelResponse) => Promise<boolean>;
    }
  | undefined
> {
  const scout = scouts.get(request);
  const names = new Set([
    ...(request.tools?.map((tool) => tool.name) ?? []),
    ...(scout?.names ?? []),
  ]);
  const external = new Set(
    options.tools.filter((tool) => tool.execution === 'external_read_only').map((tool) => tool.id),
  );
  const checked = [...names].filter((name) => external.has(name));
  const picked = async (response: LanguageModelResponse) => {
    if (!scout) return {};
    try {
      const choice = await parseJsonOutput(response);
      const closed = (scout.format && closedNativeScoutTool(choice)) || undefined;
      const named =
        choice && typeof choice === 'object' && 'tool' in choice && typeof choice.tool === 'string'
          ? choice.tool
          : undefined;
      return { closed, named };
    } catch {
      /* The existing scout parser rejects malformed output. */
      return {};
    }
  };
  const picksExternal = async (response: LanguageModelResponse) => {
    const { closed, named } = await picked(response);
    return [closed, named].some((name) => name !== undefined && external.has(name));
  };
  const accepts = (allowed: ReadonlySet<string>) => async (response: LanguageModelResponse) => {
    const permitted = (name: string) => !external.has(name) || allowed.has(name);
    const { closed, named } = await picked(response);
    return (
      response.toolCalls.every((call) => permitted(call.name)) &&
      (closed === undefined || (scout!.names.includes(closed) && permitted(closed))) &&
      (named === undefined || permitted(named))
    );
  };
  if (!checked.length) return { request, picksExternal, accepts: accepts(new Set()) };
  const admitted = await options
    .refreshExternalToolOffers?.(checked, signal)
    .catch(() => undefined);
  if (signal.aborted) return;
  const live = (id: string) => {
    try {
      return admitted?.get(id)?.() === true;
    } catch {
      return false;
    }
  };
  const retained = checked.filter(live);
  const current = () => !signal.aborted && retained.every(live);
  const denied = new Set(checked.filter((id) => !retained.includes(id)));
  if (!denied.size) return { request, current, picksExternal, accepts: accepts(new Set(retained)) };
  const tools = request.tools?.filter((tool) => !denied.has(tool.name));
  if (request.toolChoice === 'required' && !tools?.length) return;
  const narrowed = { ...request };
  if (request.toolChoice === 'none' && !tools?.length) delete narrowed.toolChoice;
  return {
    current,
    picksExternal,
    accepts: accepts(new Set(retained)),
    request: {
      ...narrowed,
      ...(tools ? { tools } : {}),
      ...(request.conversationPrefix
        ? {
            messages: filterToolHistory(request.messages, (name) => !denied.has(name)),
          }
        : {}),
      ...(scout
        ? {
            ...(scout.format
              ? {
                  responseFormat: scout.format(scout.names.filter((name) => !denied.has(name))),
                }
              : {}),
            messages: [
              ...request.messages.slice(0, -1),
              {
                role: 'system' as const,
                content: scout.render(scout.names.filter((name) => !denied.has(name))),
              },
            ],
          }
        : {}),
    },
  };
}
