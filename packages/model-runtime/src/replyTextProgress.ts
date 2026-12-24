/** Whitespace and closing JSON punctuation. A partial JSON snapshot closes its open
 * values again each time, so these characters alone are never new output. */
const closing = /[\s"'\]}]/;
const withoutClosing = (text: string) => {
  let end = text.length;
  while (end && closing.test(text[end - 1]!)) end -= 1;
  return text.slice(0, end);
};

/** The longest block that can count as a repetition. */
const longestBlock = 2_000;
/** A block must follow itself this many times without any difference. */
const repeats = 4;
/** Short runs, such as a rule under a heading, are never a repetition. */
const shortestRun = 400;
const observedTail = longestBlock * repeats;

/** The text ends in one block written over and over with no different character. */
export function endsInRepetition(text: string): boolean {
  const end = text.length - 1;
  for (let block = 1; block <= longestBlock; block += 1) {
    const run = Math.max(block * repeats, shortestRun);
    if (run > text.length) return false;
    let matched = 0;
    while (matched < run - block && text[end - matched] === text[end - matched - block])
      matched += 1;
    if (matched === run - block) return true;
  }
  return false;
}

/** Decides whether reply text moved forward. It never looks at the length of a reply:
 * a table, a list or a summary with similar sentences moves forward with each
 * different character. Only an unchanged reply, or one exact block repeated over and
 * over, does not. The caller stops a reply only after its time limit without progress. */
export function replyTextProgress() {
  let previous = '';
  let tail = '';
  return {
    delta(text: string): boolean {
      tail = (tail + text).slice(-observedTail * 2);
      return withoutClosing(text) !== '' && !endsInRepetition(withoutClosing(tail));
    },
    snapshot(text: string): boolean {
      const current = withoutClosing(text);
      tail = text.slice(-observedTail * 2);
      if (!current || current === previous) return false;
      previous = current;
      return !endsInRepetition(current);
    },
  };
}
