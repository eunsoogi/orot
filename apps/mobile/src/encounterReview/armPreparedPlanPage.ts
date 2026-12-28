import type {
  NativePlanPageSubmission,
  PreparedNativePlanPage,
} from './chatGPTPlanPageDispatch';

/** A queued React Native call is not a submission. Native must atomically
 * consume the selected permit and reprove at actual arm. Stop is wired before
 * awaiting that handoff so a locally retired operation never owns its reply. */
export async function armPreparedPlanPage(
  prepared: PreparedNativePlanPage,
  signal: AbortSignal,
  current: () => boolean,
) {
  let call: NativePlanPageSubmission | null = null;
  let retired = false;
  const stop = () => {
    if (retired) return;
    retired = true;
    try {
      if (call) call.stop();
      else prepared.cancel();
    } catch {
      // A failed cancellation cannot admit the terminal.
    }
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted || !current()) {
      stop();
      return null;
    }
    const result = prepared.admitAndSubmit();
    // A synchronous native owner has already armed by this point. Do not
    // insert a microtask where Stop can mistake that live call for a queue.
    call = result && 'then' in result ? await result : result;
    if (!call || retired || signal.aborted || !current()) {
      if (retired && call) {
        // It may have been submitted just before the cancel arrived at native.
        // Sink its rejection and retire the exact result, never replay.
        call.terminal.catch(() => undefined);
        call.stop();
      } else {
        call?.terminal.catch(() => undefined);
        stop();
      }
      return null;
    }
    const terminal = await call.terminal;
    // A reply without text is a tool call or one that ended at its output limit.
    const textless = terminal?.call ?? terminal?.cut;
    if (
      !terminal ||
      Object.keys(terminal).length !== (textless ? 2 : 1) ||
      typeof terminal.text !== 'string' ||
      (textless ? terminal.text !== '' : !terminal.text.trim()) ||
      (terminal.call && (!terminal.call.id || !terminal.call.name)) ||
      signal.aborted ||
      !current()
    ) {
      stop();
      return null;
    }
    return terminal;
  } catch {
    stop();
    return null;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
