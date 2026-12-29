import { StyleSheet } from 'react-native';

export type RenderedNode = {
  props: Record<string, unknown>;
  children: (RenderedNode | string)[] | null;
};
type RenderedText = {
  text: string;
  props: Record<string, unknown>;
  ancestors: RenderedNode[];
};

/** Every text of a rendered tree in screen order, which is also the order
 * VoiceOver reads it, with the views around it. */
export function renderedTexts(
  root: RenderedNode | RenderedNode[] | null,
): RenderedText[] {
  const found: RenderedText[] = [];
  const visit = (node: RenderedNode | string, ancestors: RenderedNode[]) => {
    if (typeof node === 'string') {
      const owner = ancestors[ancestors.length - 1]!;
      found.push({ text: node, props: owner.props, ancestors });
      return;
    }
    for (const child of node.children ?? []) visit(child, [...ancestors, node]);
  };
  for (const node of root === null ? [] : [root].flat()) visit(node, []);
  return found;
}

/** Text that follows the system size and is never cut: no line limit, no
 * scaling limit, and no surrounding view with a fixed or limited height. */
export function expectTextGrowsUncut({ props, ancestors }: RenderedText) {
  expect(props.numberOfLines).toBeUndefined();
  expect(props.allowFontScaling).not.toBe(false);
  expect(props.maxFontSizeMultiplier).toBeUndefined();
  for (const { props: view } of ancestors) {
    const style = StyleSheet.flatten(view.style as object) ?? {};
    expect(style).not.toHaveProperty('height');
    expect(style).not.toHaveProperty('maxHeight');
  }
}
