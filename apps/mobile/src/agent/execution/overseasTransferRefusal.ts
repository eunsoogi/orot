import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';

/** Requests that everything allowed except the overseas transfer row. */
const rowRefused = new WeakSet<OutboundProcessingRequest>();
const watchers = new WeakMap<
  ExecutionConsentPort,
  Set<(rowOnly: boolean) => void>
>();

export function refuseForOverseasRow(request: OutboundProcessingRequest) {
  rowRefused.add(request);
  return 'renewal_required' as const;
}

/** Tells the running turns of this same port what each of its decisions was. The
 * port keeps its identity and its answers. */
export function reportOverseasRowRefusals(port: ExecutionConsentPort) {
  const decide = port.authorize.bind(port);
  return Object.assign(port, {
    async authorize(request: OutboundProcessingRequest) {
      rowRefused.delete(request);
      const decision = await decide(request);
      if (request.remoteProcessing)
        for (const watch of watchers.get(port) ?? [])
          watch(rowRefused.has(request));
      return decision;
    },
  });
}

/** Runs one turn and tells whether the last remote request that asked for consent
 * was refused only because the row is not selected. It names no service and no
 * place where a model runs, and it decides nothing about sending. */
export async function watchOverseasRowRefusal<T>(
  port: ExecutionConsentPort,
  run: () => Promise<T>,
): Promise<{ readonly value: T; readonly rowOnly: boolean }> {
  let rowOnly = false;
  const watch = (refused: boolean) => {
    rowOnly = refused;
  };
  const running = watchers.get(port) ?? new Set();
  watchers.set(port, running.add(watch));
  try {
    return { value: await run(), rowOnly };
  } finally {
    running.delete(watch);
  }
}
