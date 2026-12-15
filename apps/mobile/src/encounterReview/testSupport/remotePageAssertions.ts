import type { harness } from './longReviewHarness';

type Run = Awaited<ReturnType<typeof harness>>;

/** Each bounded page goes to the selected model in order, and only the last
 * page carries the final transcript segment. */
export function assertOrderedPages(run: Run, widths: readonly number[]) {
  const pages = run.ordinaryGenerate.mock.calls.map(([request]) =>
    JSON.stringify(request.messages),
  );
  expect(pages).toHaveLength(widths.length);
  pages.forEach((page, index) =>
    expect(page.includes(run.final.id)).toBe(index === widths.length - 1),
  );
}

/** The explicitly saved plan links to the exact final transcript segment. */
export async function expectSavedFinalEvidence(
  run: Run,
  before: readonly { readonly id: string }[],
) {
  const added = (await run.repository.list('evidence_span')).filter(
    span => !before.some(prior => prior.id === span.id),
  );
  expect(JSON.stringify(added)).toContain(run.final.id);
}
