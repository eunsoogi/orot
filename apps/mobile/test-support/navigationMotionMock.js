/* global beforeEach, jest */

const { Animated } = require('react-native');

/** Settles short route transitions so app tests see final tabs while motion tests supply their own driver. */
const navigationAnimationDurations = new Set([90, 100, 140, 200]);
/** Settles native-driver bubble entrances whose JS opacity would otherwise remain 0 in Jest. */
const bubbleEntranceDurations = new Set([95, 115]);
const originalTiming = Animated.timing.bind(Animated);

function settlesImmediately(config) {
  if (!config || config.delay) return false;
  if (navigationAnimationDurations.has(config.duration)) return true;
  return (
    bubbleEntranceDurations.has(config.duration) &&
    config.useNativeDriver === true &&
    config.isInteraction === false
  );
}

beforeEach(() => {
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    if (!settlesImmediately(config)) {
      return originalTiming(value, config);
    }

    return {
      start: callback => {
        value.setValue(config.toValue);
        callback?.({ finished: true });
      },
      stop: () => undefined,
      reset: () => undefined,
      _startNativeLoop: () => undefined,
      _isUsingNativeDriver: () => Boolean(config.useNativeDriver),
    };
  });
});
