import { screen } from '@testing-library/react-native';

/** What the source screen says about the pressed source. */
export const shownSource = () =>
  (['content', 'missing', 'changed', 'retry'] as const).find(part =>
    screen.queryByTestId(`ai-feature-source-${part}`),
  ) ?? 'reading';

/** Every line that the open source shows, in order. */
export function shownLines(
  node = screen.getByTestId('ai-feature-source-content'),
) {
  const lines: string[] = [];
  const visit = (children: typeof node.children) => {
    for (const child of children)
      if (typeof child === 'string') lines.push(child);
      else visit(child.children);
  };
  visit(node.children);
  return lines;
}
