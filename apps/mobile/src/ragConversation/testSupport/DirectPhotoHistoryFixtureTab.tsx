import { Text } from 'react-native';
import { ConversationReadOnlyRoute } from '../../aiFeatures/integration/ConversationReadOnlyRoute';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { ConversationScreen } from '../ConversationScreen';

/** Mount the real entry surfaces against the fixture's shared conversation store. */
export function DirectPhotoHistoryFixtureTab({
  surface,
}: {
  surface: 'overview' | 'history' | 'records';
}) {
  const route = () => surface !== 'records';
  const canAct = useConversationVisibility(route, false, false, true);
  const canPaint = useConversationVisibility(route, false, false);
  if (surface === 'history') {
    return (
      <ConversationReadOnlyRoute
        navigationRouteKey="test-history"
        isEntryCurrent={canAct}
        ownsConversationPresentation={canPaint}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        services={{} as AiFeatureServices}
      />
    );
  }
  return surface === 'overview' ? (
    <ConversationScreen
      navigationRouteKey="test-overview"
      isEntryCurrent={canAct}
      ownsConversationPresentation={canPaint}
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onSend={jest.fn()}
      overviewContent={<Text>Overview fixture</Text>}
    />
  ) : (
    <Text>Records fixture</Text>
  );
}
