import { renderHook } from '@testing-library/react-native';
import type { NavigationGlassAction } from '../../navigation/NavigationGlassSurface';
import { useModalRailActions } from '../useModalRailActions';

const action = (
  id: string,
  extra: Partial<NavigationGlassAction> = {},
): NavigationGlassAction => ({
  id,
  label: id,
  accessibilityLabel: id,
  testID: id,
  railAnchor: 'top',
  ...extra,
});
const remove = action('delete', { destructive: true });

type Rail = Parameters<typeof useModalRailActions>[0];
/** A rail with room for exactly this many 48pt controls at the 60pt pitch. */
const railFor = (count: number) =>
  ({
    side: 'right',
    top: 20,
    bottom: 20,
    height: 40 + count * 60 - 12,
  }) as unknown as Rail;

const shown = async (
  count: number,
  actions: readonly NavigationGlassAction[],
) =>
  (
    await renderHook(() =>
      useModalRailActions(railFor(count), actions, jest.fn(), 'sheet'),
    )
  ).result.current.actions.map(({ id }) => id);

test('a sheet keeps Close direct and never swaps More and Delete', async () => {
  const saving = [action('close'), action('save'), remove];
  const more = [action('close'), action('save'), action('edit'), remove];
  expect(await shown(3, saving)).toEqual(['close', 'save', 'delete']);
  expect(await shown(3, more)).toEqual(['close', 'page:overflow', 'delete']);
  // Without room for Close, More and Delete, Delete is in More in both.
  for (const actions of [saving, more])
    expect(await shown(2, actions)).toEqual(['close', 'page:overflow']);
});
