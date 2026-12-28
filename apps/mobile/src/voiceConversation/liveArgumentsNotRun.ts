import type { LiveToolCall } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { ownedLiveTurnCatalog } from './ownedLiveConversationDeclarations';
import type {
  LiveCommonRegistration,
  nativeLiveCommonConversation,
} from './nativeLiveCommonConversation';

type Native = NonNullable<ReturnType<typeof nativeLiveCommonConversation>>;

/** The answer to values that a tool cannot run. Native admits exactly these
 * bytes for every tool (`LiveCommonToolCatalog.argumentsNotRun`), and decides
 * whether the model may correct itself. */
export const liveArgumentsNotRun =
  '{"reason":"invalid_arguments","status":"not_run"}';

/** Whether the stock parser of the called tool reads these arguments. */
export function readsArguments(
  tools: readonly {
    readonly id: string;
    parseInput(value: unknown): JsonObject | undefined;
  }[],
  { name, args }: LiveToolCall,
) {
  try {
    return tools.some(
      tool => tool.id === name && Boolean(tool.parseInput(JSON.parse(args))),
    );
  } catch {
    return false;
  }
}

/** Answer one request that no tool ran for. Silence would leave the model
 * waiting. Neither a record nor the refused values go into the answer. */
export async function answerArgumentsNotRun(input: {
  readonly call: LiveToolCall;
  readonly registration: LiveCommonRegistration;
  readonly native: Pick<Native, 'attestTurn' | 'claim' | 'settle'>;
  readonly owns: (call: LiveToolCall) => boolean;
}) {
  const { call, registration, native, owns } = input;
  if (
    !owns(call) ||
    !native.attestTurn(call, ownedLiveTurnCatalog(registration.tools))
  )
    return;
  const release = native.claim(call, liveArgumentsNotRun, () => () => {});
  if (!release) return;
  try {
    await native.settle(call, liveArgumentsNotRun);
  } finally {
    release();
  }
}
