import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { appDataReads } from '../conversationTools/appDataReads';
import {
  healthNumericObjectToolSchema,
  healthNumericToolSchema,
} from '../healthEvidence/healthContext/numericRequest';
import {
  usesFixedOverviewRead,
  usesRelativeOverview,
  usesClosedPossibilityScout,
} from './routedPossibilityVersions';

/** Keep the exact canonical object understood by the shared parser. Each
 * branch requires its operations, so an empty placeholder cannot be generated. */
export function routedDiseaseNumericTools(
  version: string,
  tools: readonly EvidenceSearchTool[],
) {
  if (!usesClosedPossibilityScout(version)) return tools;
  return tools.map(tool => {
    if (
      tool.id !== appDataReads.health ||
      tool.execution !== 'local_read_only' ||
      tool.sourceKind !== 'personal_record' ||
      tool.nativeToolInputSchema
    )
      return tool;
    const { properties } = tool.inputSchema;
    if (
      !properties ||
      typeof properties !== 'object' ||
      Array.isArray(properties) ||
      !('numeric' in properties)
    )
      return tool;
    const numeric = properties.numeric;
    const compact = healthNumericToolSchema();
    if (
      !numeric ||
      typeof numeric !== 'object' ||
      Array.isArray(numeric) ||
      !('type' in numeric) ||
      !('description' in numeric) ||
      numeric.type !== compact.type ||
      numeric.description !== compact.description ||
      Object.keys(numeric).length !== 2
    )
      return tool;
    if (usesFixedOverviewRead(version)) {
      const excluded = usesRelativeOverview(version)
        ? ['numeric', 'window']
        : ['numeric'];
      const standard = Object.fromEntries(
        Object.entries(properties).filter(([name]) => !excluded.includes(name)),
      );
      return {
        ...tool,
        nativeToolInputSchema: { ...tool.inputSchema, properties: standard },
        parseInput(input: unknown) {
          if (
            input &&
            typeof input === 'object' &&
            excluded.some(name => Object.hasOwn(input, name))
          )
            return undefined;
          return tool.parseInput(input);
        },
      };
    }
    const object = healthNumericObjectToolSchema();
    const { comparison, threshold } = object.properties;
    const variant = (
      fields: JsonObject,
      required: readonly (keyof typeof object.properties)[],
    ) => ({
      type: 'object',
      additionalProperties: false,
      properties: fields,
      required,
    });
    return {
      ...tool,
      nativeToolInputSchema: {
        ...tool.inputSchema,
        properties: {
          ...properties,
          numeric: {
            description: object.description,
            anyOf: [
              variant({ comparison }, ['comparison']),
              variant({ threshold }, ['threshold']),
              variant({ comparison, threshold }, ['comparison', 'threshold']),
            ],
          },
        },
      },
    };
  });
}
