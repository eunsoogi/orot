import { isVoiceSystemCallEvent } from '../voiceSystemCallEvent';

it.each([
  [{ callId: 'current', active: true }, true],
  [{ callId: 'current', active: false }, true],
  [{ callId: '', active: false }, true],
  [{ callId: 'current', active: 1 }, false],
  [{ callId: 'current', active: 'true' }, false],
  [{ callId: 1, active: true }, false],
  [{ callId: 'current' }, false],
  [{ active: true }, false],
])('keeps the existing status predicate for %p', (event, accepted) => {
  expect(isVoiceSystemCallEvent(event)).toBe(accepted);
});

it('reads call identity first and never reads active for a foreign shape', () => {
  const active = jest.fn(() => true);
  const callId = jest.fn(() => 3);
  const event = Object.defineProperties(
    {},
    {
      callId: { get: callId },
      active: { get: active },
    },
  );

  expect(isVoiceSystemCallEvent(event)).toBe(false);
  expect(callId).toHaveBeenCalledTimes(1);
  expect(active).not.toHaveBeenCalled();
});
