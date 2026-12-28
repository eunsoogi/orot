import type { ComponentProps } from 'react';
import { ConversationReadOnlyRoute } from '../src/aiFeatures/integration/ConversationReadOnlyRoute';
import type { NavigationRouteActions } from '../src/navigation/NavigationRouteAdapter';

type HistoryProps = ComponentProps<typeof ConversationReadOnlyRoute>;

/** The History of the app, over the synthetic session store of a probe. */
export function ProbeReadOnlyHistory<RouteName extends string>({
  navigation,
  onOpenSource = () => {},
  resolveToolSource,
}: {
  readonly navigation: NavigationRouteActions<RouteName>;
  readonly onOpenSource?: HistoryProps['onOpenSource'];
  readonly resolveToolSource?: HistoryProps['services']['resolveToolSource'];
}) {
  return (
    <ConversationReadOnlyRoute
      navigationRouteKey={navigation.route.key}
      isEntryCurrent={navigation.ownership?.isCurrent}
      ownsConversationPresentation={navigation.ownership?.isRouteActive}
      onBack={navigation.onBack}
      onOpenSource={onOpenSource}
      services={{ resolveToolSource } as HistoryProps['services']}
    />
  );
}
