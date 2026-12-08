import { t } from '../i18n';

/** Shared destination symbols describe conversation and overview, not branding or a home route. */
export const rootTabItems = [
  {
    id: 'overview',
    label: t('navigation.tabs.overview'),
    accessibilityLabel: t('navigation.tabs.overviewAccessibility'),
    testID: 'navigation-tab-overview',
    systemImageName: 'square.grid.2x2',
    selectedSystemImageName: 'square.grid.2x2.fill',
    fallbackSymbol: '▦',
  },
  {
    id: 'diet',
    label: t('navigation.tabs.diet'),
    accessibilityLabel: t('navigation.tabs.dietAccessibility'),
    testID: 'navigation-tab-diet',
    systemImageName: 'fork.knife',
    selectedSystemImageName: 'fork.knife',
    fallbackSymbol: '♨',
  },
  {
    id: 'records',
    label: t('navigation.tabs.records'),
    accessibilityLabel: t('navigation.tabs.recordsAccessibility'),
    testID: 'navigation-tab-records',
    systemImageName: 'doc.text',
    selectedSystemImageName: 'doc.text.fill',
    fallbackSymbol: '▤',
  },
  {
    id: 'settings',
    label: t('navigation.tabs.settings'),
    accessibilityLabel: t('navigation.tabs.settingsAccessibility'),
    testID: 'navigation-tab-settings',
    systemImageName: 'gearshape',
    selectedSystemImageName: 'gearshape.fill',
    fallbackSymbol: '⚙',
  },
] as const;

// Historical notification callers still select Conversation; the root maps them to Overview.
export type AppRootTab = (typeof rootTabItems)[number]['id'] | 'conversation';

export interface NavigationRootTabs {
  readonly activeTab: AppRootTab;
  /** Distinguishes nested content while retaining its parent navigation selection. */
  readonly contentKey?: AppRootTab;
  readonly onSelect: (tab: AppRootTab) => void | Promise<unknown>;
}

/** Keeps nested content distinct while its parent tab remains selected. */
export function createNavigationRootTabs(
  contentKey: AppRootTab,
  onSelect: NavigationRootTabs['onSelect'],
): NavigationRootTabs {
  return {
    activeTab: contentKey === 'conversation' ? 'overview' : contentKey,
    contentKey,
    onSelect,
  };
}
