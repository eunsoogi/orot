import { fireEvent } from '@testing-library/react-native';

/** A mocked native host must settle its current portal before sending actions. */
export function reportShortRailMount(
  surface: Parameters<typeof fireEvent>[0],
  mounted: boolean,
  order: number,
) {
  const { shortRailMountRequest, scrollRailPlan } = surface.props;
  return fireEvent(surface, 'shortRailMount', {
    nativeEvent: {
      request: shortRailMountRequest.request,
      plan: scrollRailPlan.identity,
      order,
      mounted,
    },
  });
}
