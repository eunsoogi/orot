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
