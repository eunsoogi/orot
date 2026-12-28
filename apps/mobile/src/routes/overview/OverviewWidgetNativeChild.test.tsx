import { render, screen } from '@testing-library/react-native';
import { Text, View } from 'react-native';
import { OverviewWidgetLongPressSurface } from './OverviewWidgetLongPressSurface';

/** A card row as the heart panel builds it: one value replaces its reserved space
 * between siblings that stay mounted. */
function Card({ loading }: { readonly loading: boolean }) {
  return (
    <View testID="card">
      <Text>before</Text>
      {loading ? <View style={{ opacity: 0 }} /> : <Text>66 BPM</Text>}
      <Text>after</Text>
    </View>
  );
}

// React Native leaves a replaced middle child of a legacy native view unmounted.
// Jest has no native views, so this keeps the boundary that prevents the case.
test('keeps one uncollapsed native child while a card value replaces its loading row', async () => {
  const surface = (loading: boolean) => (
    <OverviewWidgetLongPressSurface enabled onDrag={jest.fn()} testID="surface">
      <Card loading={loading} />
    </OverviewWidgetLongPressSurface>
  );
  const only = () => {
    const { children } = screen.getByTestId('surface');
    expect(children).toHaveLength(1);
    const [child] = children;
    if (!child || typeof child === 'string')
      throw new Error('The surface must own one native view.');
    return child;
  };
  const view = await render(surface(true));
  const first = only();
  expect(first.props.collapsable).toBe(false);

  await view.rerender(surface(false));
  expect(only()).toBe(first);
  expect(first).toContainElement(screen.getByText('66 BPM'));
});
