import type { TaskResponderContract } from '@orot/agent-runtime';
import { isObject } from './taskHistory';

type ResultSchema = TaskResponderContract['resultSchema'];

/** Change only provider-facing guidance; feature owners still decide when it applies. */
export function describeConversationA2UIFrames(
  schema: ResultSchema,
  describe: (current: string) => string,
): ResultSchema {
  if (!isObject(schema.properties)) return schema;
  const frames = schema.properties.a2uiFrames;
  if (!isObject(frames) || typeof frames.description !== 'string')
    return schema;
  return {
    ...schema,
    properties: {
      ...schema.properties,
      a2uiFrames: {
        ...frames,
        description: describe(frames.description),
      },
    },
  };
}

// Only the optional presentation instructions are shorter. The response
// schema, admitted frames, validators, tool catalog and evidence are unchanged.
const compactFrameDescription =
  'Optional A2UI 1.0 presentation. Use [] when plain prose is best. Otherwise return an ordered array of JSON message strings, with version 1.0 and the same surfaceId orot:response:draft; create the surface before updating it. Use the basic catalog at https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json. Preserve the accepted answer verbatim and in reading order. Keep only app-supported frames, components and data bindings. An action must match the app-supplied action scope; never invent permissions, values or actions. If unsure, return [].';

/** Apply the established compact description without changing schema shape. */
export function compactConversationFrameGuidance(
  schema: ResultSchema,
): ResultSchema {
  return describeConversationA2UIFrames(schema, () => compactFrameDescription);
}
