import { screen } from '@testing-library/react-native';
import { appColors } from '../src/layout/appColors';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from '../src/layout/iconSizing';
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

function inlineImage(source: unknown): boolean {
  if (typeof source === 'string') return /^\s*data:image\//i.test(source);
  if (Array.isArray(source)) return source.some(inlineImage);
  if (source && typeof source === 'object' && 'uri' in source)
    return typeof source.uri === 'string' && inlineImage(source.uri);
  return false;
}

/** Forbid artwork anywhere on the guarded surface, not just inside its key tiles. */
export function expectNoProviderArtwork(testID: string) {
  const nodes = hostNodes(screen.getByTestId(testID));
  expect(
    nodes.filter(
      node =>
        node.type === 'Image' ||
        node.type === 'AppHealthDecoration' ||
        /^RNSVG/i.test(node.type),
    ),
  ).toHaveLength(0);
  expect(
    nodes.filter(node =>
      [node.props.source, node.props.src, node.props.uri, node.props.href].some(
        inlineImage,
      ),
    ),
  ).toHaveLength(0);
  expect(
    nodes
      .map(node => node.props.symbolName as unknown)
      .filter(name => typeof name === 'string' && vendor.test(name)),
  ).toEqual([]);
}

/** `tiles` provider tiles each hold one decorative, token-sized key symbol. */
export function expectOnlyKeyTiles(testID: string, tiles: number) {
  expectNoProviderArtwork(testID);
  const nodes = hostNodes(screen.getByTestId(testID));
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
  for (const key of keys) {
    expect(key.props.pointSize).toBe(COMPACT_APP_SYMBOL_POINT_SIZE);
    expect(key.props.tintColor).toBe(appColors.primary);
    expect(key.props.accessibilityElementsHidden).toBe(true);
    expect(key.props.importantForAccessibility).toBe('no-hide-descendants');
  }
  expect(
    inside.filter(content => content[0]?.props.symbolName === 'key.fill'),
  ).toHaveLength(tiles);
}
