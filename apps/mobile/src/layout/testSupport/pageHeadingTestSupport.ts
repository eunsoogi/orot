import { StyleSheet } from 'react-native';
import type { TestInstance, TestNode } from 'test-renderer';
import { pageHeadingStyles } from '../pageHeadingPresentation';

/** Host assertions for screens that reuse the Settings sub-page title.
 * They check the rendered contract (header role, shared 34pt/700 type, text)
 * rather than a component name, so a local look-alike style fails them. */
export function expectSharedPageHeading(heading: TestInstance, text?: string) {
  expect(heading.props.accessibilityRole).toBe('header');
  const style = StyleSheet.flatten(heading.props.style);
  expect(style.fontSize).toBe(pageHeadingStyles.title.fontSize);
  expect(style.fontWeight).toBe(pageHeadingStyles.title.fontWeight);
  if (text !== undefined) expect(textOf(heading)).toBe(text);
}

/** The title scrolls with the body when the route's scroll owner contains it. */
export function expectInside(child: TestInstance, ancestor: TestInstance) {
  let node: TestInstance | null = child.parent;
  while (node && node !== ancestor) node = node.parent;
  expect(node).toBe(ancestor);
}

function textOf(node: TestNode): string {
  if (typeof node === 'string') return node;
  return node.children.map(textOf).join('');
}

/** Finds a title by test ID and checks both contracts within one scope,
 * such as a retained route scene. */
export function expectPageHeadingInside(
  scope: { getByTestId: (testID: string) => TestInstance },
  titleTestID: string,
  ownerTestID = 'navigation-route-scroll',
) {
  const title = scope.getByTestId(titleTestID);
  expectSharedPageHeading(title);
  expectInside(title, scope.getByTestId(ownerTestID));
}
