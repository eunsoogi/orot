import type { LiveToolCall } from '@orot/agent-runtime';

/** The one native challenge a call currently owns in JS. A retired challenge
 * never becomes current again, and only an explicit retirement aborts it. */
export function liveCommonCallOwner(
  current: () => boolean,
  challenge: (call: LiveToolCall) => boolean,
) {
  const retired = new Set<string>();
  let observed: LiveToolCall | undefined;
  let retirement: AbortController | undefined;
  const owns = (call: LiveToolCall) =>
    current() && call === observed && challenge(call);
  const release = () => {
    const pending = retirement;
    observed = undefined;
    retirement = undefined;
    pending?.abort();
  };
  return {
    owns,
    release,
    call: () => observed,
    clear() {
      if (observed) retired.add(observed.challengeId);
      release();
    },
    /** A normal successor can arrive before the acknowledged predecessor's
     * bridge promise resolves, so observing it does not abort that owner. */
    observe(call: LiveToolCall) {
      if (
        !current() ||
        retired.has(call.challengeId) ||
        (observed && owns(observed))
      )
        return;
      observed = call;
      retirement = new AbortController();
      return retirement.signal;
    },
  };
}
