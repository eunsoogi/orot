interface Scope {
  start: number;
  end: number;
  children: Scope[];
  topic: boolean;
  rendered: string;
}

const newScope = (start: number, end: number): Scope => ({
  start,
  end,
  children: [],
  topic: false,
  rendered: '',
});

function parseScopes(text: string) {
  const root = newScope(0, text.length);
  const stack = [root];
  const closed: Scope[] = [];
  for (const { 0: mark, index } of text.matchAll(/[()（）]/gu)) {
    const scope = stack.at(-1)!;
    if (mark === '(' || mark === '（') {
      stack.push(newScope(index + 1, text.length));
    } else if (
      scope !== root &&
      mark === (text[scope.start - 1] === '(' ? ')' : '）')
    ) {
      scope.end = index;
      stack.pop();
      stack.at(-1)!.children.push(scope);
      closed.push(scope);
    }
  }
  // An unmatched opener is prose. Its balanced children keep their own scope.
  while (stack.length > 1) {
    const { children } = stack.pop()!;
    stack.at(-1)!.children = stack.at(-1)!.children.concat(children);
  }
  return { root, closed };
}

function joinScope(
  text: string,
  scope: Scope,
  render: (child: Scope) => string,
) {
  let cursor = scope.start;
  const parts: string[] = [];
  for (const child of scope.children) {
    parts.push(text.slice(cursor, child.start - 1), render(child));
    cursor = child.end + 1;
  }
  parts.push(text.slice(cursor, scope.end));
  return parts.join('');
}

// Mask only the direct children, so their contents cannot supply a topic to
// their parent or siblings. Keep source offsets and punctuation outside them.
const maskChild = ({ start, end }: Scope) => '\0'.repeat(end - start + 2);

export function maskParentheticals(text: string) {
  return joinScope(text, parseScopes(text).root, maskChild);
}

export function rewriteParentheticals(
  text: string,
  topicAt: (masked: string, offset: number, inheritsTopic: boolean) => boolean,
  rewrite: (
    inner: string,
    open: string,
    close: string,
    inheritsTopic: boolean,
  ) => string,
) {
  const { root, closed } = parseScopes(text);
  // Assign context outside in, then rewrite inside out without recursive calls.
  for (const scope of [root, ...closed.slice().reverse()]) {
    if (!scope.children.length) continue;
    const masked = joinScope(text, scope, maskChild);
    for (const child of scope.children) {
      child.topic = topicAt(masked, child.start - 1 - scope.start, scope.topic);
    }
  }
  const rendered = (child: Scope) => child.rendered;
  for (const scope of closed) {
    scope.rendered = rewrite(
      joinScope(text, scope, rendered),
      text[scope.start - 1]!,
      text[scope.end]!,
      scope.topic,
    );
  }
  return joinScope(text, root, rendered);
}
