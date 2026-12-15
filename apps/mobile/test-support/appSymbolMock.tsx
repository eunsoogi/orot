import { View } from 'react-native';

/** A symbol normally contributes no test node. Only identity checks request
 * a host view, with the same prefix the suite uses for its selectors. */
export function appSymbolMock(prefix?: string) {
  return {
    AppSymbol:
      prefix === undefined
        ? () => null
        : ({ name }: { name: string }) => <View testID={prefix + name} />,
  };
}

/** Use a spy only when the suite inspects which symbol props were supplied. */
export function observedSymbolMock() {
  return { AppSymbol: jest.fn(() => null) };
}
