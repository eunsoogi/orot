import type { EligiblePromptTurn } from '../../storage/conversationPromptTurns';
type Parent = Pick<EligiblePromptTurn, 'id' | 'createdAt' | 'digest'>;

/** Only the original admitted ordered prefix may be summarized; do not adopt a
 * later append as an input for an existing user's request. */
export function originalMeasuredDialogueTail(parents?: readonly Parent[]) {
  return (
    turns: readonly EligiblePromptTurn[],
    prefix: readonly Parent[] = [],
  ) => {
    if (!parents) return turns;
    const same = (a: Parent, b: Parent | undefined) =>
      a.id === b?.id && a.createdAt === b.createdAt && a.digest === b.digest;
    if (
      prefix.length > parents.length ||
      !prefix.every((entry, at) => same(entry, parents[at]))
    )
      return;
    const expected = parents.slice(prefix.length);
    if (!expected.every((entry, at) => same(entry, turns[at]))) return;
    return turns.slice(0, expected.length);
  };
}
