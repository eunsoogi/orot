import { screen } from '@testing-library/react-native';
import { providerSettingsStyles } from '../src/layout/providerSettingsPresentation';

// #3359: providers are shown by name and the key icon, never a company logo
// (using a logo needs that company's permission).

type HostNode = ReturnType<typeof screen.getByTestId>;
const hostNodes = (node: HostNode): HostNode[] => [
  node,
  ...node.children.flatMap(child =>
    typeof child === 'string' ? [] : hostNodes(child),
  ),
];

const vendor = /openai|chatgpt|anthropic|claude|gemini|google|blossom/i;

/** `tiles` provider tiles under `testID` hold exactly the key symbol and nothing
 * else, whatever a call site passes in; no image and no vendor symbol appears
 * anywhere on the surface. */
export function expectOnlyKeyTiles(testID: string, tiles: number) {
  const nodes = hostNodes(screen.getByTestId(testID));
  expect(nodes.filter(node => node.type === 'Image')).toHaveLength(0);
  expect(
    nodes
      .map(node => node.props.symbolName as unknown)
      .filter(name => typeof name === 'string' && vendor.test(name)),
  ).toEqual([]);
  // Each tile (account headers, and model rows with their own symbol) holds
  // one system symbol and nothing beside it.
  const inside = nodes
    .filter(node => node.props.style === providerSettingsStyles.icon)
    .map(tile => hostNodes(tile).slice(1));
  for (const content of inside) {
    expect(content).toHaveLength(1);
    expect(typeof content[0]?.props.symbolName).toBe('string');
  }
  const keys = nodes.filter(node => node.props.symbolName === 'key.fill');
  expect(keys).toHaveLength(tiles);
  expect(
    inside.filter(content => content[0]?.props.symbolName === 'key.fill'),
  ).toHaveLength(tiles);
}
