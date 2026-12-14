import { isCanonicalNativePublicMedicalResult } from '@orot/agent-runtime';
import type { LanguageModelRequest, ToolCall } from '@orot/model-runtime';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { europePmcConversationTool } from '../aiFeatures/integration/explicitConversationLiteratureRoute';
import {
  LOCAL_MEDGEMMA_MODEL,
  LOCAL_MEDGEMMA_PROVIDER,
} from '../providers/medgemma/localMedGemmaSelection';
import type { SelectedNativeLiteraturePress } from '../aiFeatures/integration/sceneNativeLiteratureEntry';
import type { LocalMedGemmaPublicLiteratureSession } from '../providers/medgemma/selectedLocalMedGemmaPublicLiterature';

type Completion = NonNullable<
  NonNullable<
    LocalMedGemmaPublicLiteratureSession['medicalSearchOwner']
  >['publishNativePublicResult']
>;
type NativeCallback = (result: unknown) => void;
export interface MountedNativeLiteratureSessionHandle {
  readonly pressedDraft: string;
  begin(callback: NativeCallback): boolean;
  current(): boolean;
  retire(): void;
  start(
    caption: string,
    approvedFunctions: string,
    maxOutputTokens: number,
    publicTaskInput: string,
    callback: NativeCallback,
  ): boolean;
  bindSearch(run: string, operation: string): boolean;
  publish(offer: Parameters<Completion>[0], callback: NativeCallback): boolean;
  takeVerifiedStop(): string | false;
}

function awaitNative(
  signal: AbortSignal,
  start: (done: NativeCallback) => boolean,
): Promise<unknown> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = (value: unknown) => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    };
    const abort = () => finish(false);
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (signal.aborted || !start(finish)) finish(false);
    } catch {
      finish(false);
    }
  });
}

function canonicalProgram(request: LanguageModelRequest, pressedDraft: string) {
  const [system, user, references, output, ...toolGuidance] = request.messages;
  const [tool] = request.tools ?? [];
  if (
    toolGuidance.length < 1 ||
    toolGuidance.length > 2 ||
    !toolGuidance.every(
      (message): message is { role: 'system'; content: string } =>
        message.role === 'system' && typeof message.content === 'string',
    ) ||
    system?.role !== 'system' ||
    typeof system.content !== 'string' ||
    user?.role !== 'user' ||
    typeof user.content !== 'string' ||
    references?.role !== 'user' ||
    typeof references.content !== 'string' ||
    !references.content.startsWith('Allowed citation references (') ||
    !references.content.endsWith('\n[]') ||
    output?.role !== 'user' ||
    typeof output.content !== 'string' ||
    request.tools?.length !== 1 ||
    tool?.name !== europePmcConversationTool ||
    request.toolChoice !== 'required'
  )
    return;
  try {
    const task: unknown = JSON.parse(user.content);
    const contract: unknown = JSON.parse(output.content);
    if (
      typeof task !== 'object' ||
      task === null ||
      !('question' in task) ||
      task.question !== pressedDraft.trim() ||
      typeof contract !== 'object' ||
      contract === null ||
      !('outputRequirements' in contract) ||
      !('responseSchema' in contract)
    )
      return;
    return {
      caption: [
        system.content,
        ...toolGuidance.map(message => message.content),
      ].join('\n'),
      // LiteRT's strict receiver accepts one user object. Preserve both
      // stock task messages, in order, without rewriting the response schema.
      input: JSON.stringify([task, references.content, contract]),
      tools: JSON.stringify([
        {
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          },
        },
      ]),
      tokens: request.maxOutputTokens ?? 4096,
    };
  } catch {
    return;
  }
}

export function adaptMountedNativeLiteraturePress(
  native: MountedNativeLiteratureSessionHandle,
): SelectedNativeLiteraturePress {
  const pressedDraft = native.pressedDraft;
  const selection = {
    providerId: LOCAL_MEDGEMMA_PROVIDER,
    modelId: LOCAL_MEDGEMMA_MODEL,
  };
  const controller = new AbortController();
  const current = () => !controller.signal.aborted && native.current();
  let admitted = false;
  const state = subscribeToAppStateChanges(status => {
    if (status !== 'active') retire();
  });
  function retire() {
    if (controller.signal.aborted) return;
    controller.abort();
    state.remove();
    native.retire();
  }
  const subscribe = (listener: () => void) => {
    controller.signal.addEventListener('abort', listener, { once: true });
    if (!current()) listener();
    return () => controller.signal.removeEventListener('abort', listener);
  };
  const publishNativePublicResult: Completion = async offer => {
    if (
      !current() ||
      !isCanonicalNativePublicMedicalResult(offer) ||
      !offer.isCurrent()
    )
      return false;
    const result = await awaitNative(offer.signal, done =>
      native.publish(offer, done),
    );
    return result === true && current() && offer.isCurrent();
  };
  return {
    pressedDraft,
    selection,
    isCurrent: current,
    subscribeInvalidation: subscribe,
    retire,
    selectedRuntime: {
      async admit(selected) {
        if (
          admitted ||
          !current() ||
          selected.providerId !== selection.providerId ||
          selected.modelId !== selection.modelId
        )
          return;
        admitted = true;
        return {
          selection,
          current,
          subscribe,
          // The outer stock service owns the final press/scene through Graph publication.
          retire() {},
          medicalSearchOwner: {
            owns: search =>
              current() &&
              !search.signal.aborted &&
              search.sourceId === 'europe-pmc' &&
              native.bindSearch(search.operationRunId, search.operationKey),
            subscribeInvalidation: subscribe,
            publishNativePublicResult,
          },
          async start(request, signal) {
            const program =
              current() && canonicalProgram(request, pressedDraft);
            if (!program) return { status: 'unavailable' };
            const reply = await awaitNative(signal, done =>
              native.start(
                program.caption,
                program.tools,
                program.tokens,
                program.input,
                done,
              ),
            );
            if (
              !current() ||
              signal.aborted ||
              !reply ||
              typeof reply !== 'object' ||
              !('callId' in reply) ||
              typeof reply.callId !== 'string' ||
              !('arguments' in reply) ||
              typeof reply.arguments !== 'string'
            )
              return { status: 'unavailable' };
            try {
              const call: ToolCall = {
                id: reply.callId,
                name: europePmcConversationTool,
                arguments: JSON.parse(reply.arguments),
              };
              return { status: 'pending', call };
            } catch {
              return { status: 'unavailable' };
            }
          },
          async resume(signal) {
            const text =
              current() && !signal.aborted && native.takeVerifiedStop();
            return typeof text === 'string' && text.trim()
              ? {
                  status: 'verified-stop',
                  response: { text, finishReason: 'complete', toolCalls: [] },
                }
              : { status: 'unavailable' };
          },
        };
      },
    },
  };
}
