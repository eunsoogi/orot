import type { GroundedRagAnswer } from '../../task';

export type BenchAnswerKind = NonNullable<GroundedRagAnswer['answerKind']>;

type AppOutcome = { readonly status: string };
type GraphResult =
  | {
      readonly status: 'result';
      readonly value?: { readonly answerKind?: unknown };
    }
  | { readonly status: string };

const kinds: ReadonlySet<unknown> = new Set([
  'grounded',
  'conversation',
  'prior_output',
]);
export const isBenchAnswerKind = (value: unknown): value is BenchAnswerKind =>
  kinds.has(value);

type Run = {
  graph: WeakMap<AppOutcome, BenchAnswerKind>;
  presented: WeakMap<AppOutcome, BenchAnswerKind>;
  graphCount: number;
  presentationCount: number;
};
const { AsyncLocalStorage } = require('node:async_hooks') as {
  AsyncLocalStorage: new <T>() => {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
  };
};
const context = new AsyncLocalStorage<Run>();

/** Observes only the installed app graph result and the existing acceptance
 * output; never responds, observes previews, or decodes provider packets. */
export function noteBenchmarkGraph(result: GraphResult, accepted: AppOutcome) {
  const run = context.getStore();
  if (!run) return;
  run.graphCount++;
  if (result.status !== 'result' || accepted.status !== 'answer') return;
  const kind = 'value' in result ? result.value?.answerKind : undefined;
  if (isBenchAnswerKind(kind)) run.graph.set(accepted, kind);
}

/** The app may decorate that same accepted outcome during final retention.
 * Only the real finish function may attest the input-to-output adjacency. */
export function noteBenchmarkPresentation(
  accepted: AppOutcome,
  presented: AppOutcome,
) {
  const run = context.getStore();
  if (!run) return;
  run.presentationCount++;
  const kind = run.graph.get(accepted);
  if (kind && presented.status === 'answer') run.presented.set(presented, kind);
}

export async function captureBenchmarkAnswer<T extends AppOutcome>(
  perform: () => Promise<T>,
) {
  const run: Run = {
    graph: new WeakMap(),
    presented: new WeakMap(),
    graphCount: 0,
    presentationCount: 0,
  };
  return context.run(run, async () => {
    const outcome = await perform();
    const validatedAnswerKind =
      outcome.status === 'answer' &&
      run.graphCount === 1 &&
      run.presentationCount === 1
        ? run.presented.get(outcome)
        : undefined;
    return { outcome, validatedAnswerKind };
  });
}
