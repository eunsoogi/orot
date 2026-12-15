/** Orot-owned stages exclude model time; durations are host milliseconds. */
export function healthSummaryGenerationStageTimes(
  marks: Record<string, number>,
  model: readonly { start: number; end: number; final: boolean }[],
) {
  const final = model.filter(call => call.final);
  const lastModelEnd = model.at(-1)?.end ?? marks.end!;
  let toolRounds = 0;
  for (let index = 1; index < model.length; index++)
    toolRounds += model[index]!.start - model[index - 1]!.end;
  return {
    contextPreparation: (model[0]?.start ?? marks.end!) - marks.start!,
    modelWait: model.reduce((sum, call) => sum + call.end - call.start, 0),
    firstModelResponse: model[0] ? model[0].end - model[0].start : 0,
    toolAndRetryRounds: toolRounds,
    finalAttempts: final.length,
    validation: (marks.saveStart ?? marks.end!) - lastModelEnd,
    save: marks.saveStart ? marks.saveEnd! - marks.saveStart : 0,
    displayRead: marks.displayEnd! - marks.end!,
    total: marks.end! - marks.start!,
  };
}

/** Jest's monotonic host clock, not an app or native dependency. */
export function fixtureNow() {
  const clock = globalThis as typeof globalThis & {
    performance: { now(): number };
  };
  return clock.performance.now();
}
