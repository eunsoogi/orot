import { CallbackManager, CallbackManagerForChainRun } from '@langchain/core/callbacks/manager';
import { v4 as createUuid } from '@langchain/core/utils/uuid';

/** Graph runs that carry health text (encounter review candidates, conversation
 * turns and summaries). Raw graph lifecycle events have no external telemetry opt-in. */
export class PrivateGraphCallbacks extends CallbackManager {
  // LangChain configure hooks can add ambient handlers even when callbacks is an empty array.
  // Keep the boundary on every copied manager and descendant run, without mutating global tracing state.
  addHandler(): void {}
  setHandlers(): void {}
  copy(): CallbackManager {
    return new PrivateGraphCallbacks();
  }

  async handleChainStart(
    ...args: Parameters<CallbackManager['handleChainStart']>
  ): Promise<CallbackManagerForChainRun> {
    return new PrivateGraphChainRun(args[2] ?? createUuid(), [], [], [], [], {}, {});
  }
}

class PrivateGraphChainRun extends CallbackManagerForChainRun {
  getChild(): CallbackManager {
    return new PrivateGraphCallbacks();
  }
}
