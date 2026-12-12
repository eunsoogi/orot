import type { LanguageModelRequest } from '@orot/model-runtime';

// Native ownership travels outside model messages and only through the local adapter.
const dailyRequests = new WeakMap<
  LanguageModelRequest,
  { dailyOwner: string; dailyProtection: string } | null
>();
export function bindDailyAppleRequest(
  request: LanguageModelRequest,
  dailyOwner: string,
  dailyProtection: string,
) {
  dailyRequests.set(request, { dailyOwner, dailyProtection });
}

export function takeDailyAppleRequest(request: LanguageModelRequest) {
  const binding = dailyRequests.get(request);
  if (binding) dailyRequests.set(request, null);
  return binding;
}
export const isDailyAppleRequest = (request: LanguageModelRequest) =>
  dailyRequests.has(request);
