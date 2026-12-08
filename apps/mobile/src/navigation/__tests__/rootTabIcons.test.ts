import { createNativeNavigationBindings } from '../nativeNavigationActions';
import { createNavigationController } from '../navigationController';
import { rootTabItems } from '../rootTabs';

/** Icon variants must retain the same destination and accessible identity. */
// The diet symbol has no filled variant; selection shows through the native tint and capsule.
test.each([
  ['overview', 'square.grid.2x2', 'square.grid.2x2.fill', '▦', '한눈에 탭'],
  ['diet', 'fork.knife', 'fork.knife', '♨', '식단 탭'],
  ['records', 'doc.text', 'doc.text.fill', '▤', '기록 탭'],
  ['settings', 'gearshape', 'gearshape.fill', '⚙', '설정 탭'],
] as const)(
  'keeps %s symbols consistent across selection states',
  (id, symbol, selectedSymbol, fallback, label) => {
    const controller = createNavigationController<'home'>('home');
    expect(rootTabItems.find(item => item.id === id)?.fallbackSymbol).toBe(
      fallback,
    );
    for (const selected of [false, true]) {
      const { actions } = createNativeNavigationBindings({
        controller,
        snapshot: controller.getSnapshot(),
        backDisabled: false,
        rootTabs: {
          activeTab: selected ? id : id === 'overview' ? 'records' : 'overview',
          onSelect: jest.fn(),
        },
      });
      expect(actions.find(action => action.id === `tab-${id}`)).toEqual(
        expect.objectContaining({
          systemImageName: selected ? selectedSymbol : symbol,
          accessibilityLabel: label,
          selected,
          disabled: false,
          rootTab: true,
          testID: `navigation-tab-${id}`,
        }),
      );
    }
  },
);
