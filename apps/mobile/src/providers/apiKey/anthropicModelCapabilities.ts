import { isRecord } from './wireJson';

// The models endpoint reports nested support flags, not booleans on the model.
export function anthropicModelCapabilities(value: unknown) {
  if (!isRecord(value)) return {};
  const search = isRecord(value.server_tools)
    ? value.server_tools.web_search
    : undefined;
  const supports = (capability: unknown) =>
    isRecord(capability) && capability.supported === true;
  return {
    ...(supports(value.image_input) ? { directPhoto: true as const } : {}),
    ...(supports(value.structured_outputs)
      ? { structuredPhoto: true as const }
      : {}),
    ...(supports(search) ? { publicSearch: true as const } : {}),
  };
}
