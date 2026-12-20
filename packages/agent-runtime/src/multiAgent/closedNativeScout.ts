import type { StructuredOutputFormat } from '@orot/model-runtime';

const prefix = 'read:';

export function closedNativeScoutTool(value: unknown): string | undefined {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !('choice' in value) ||
    typeof value.choice !== 'string' ||
    !value.choice.startsWith(prefix)
  )
    return undefined;
  return value.choice.slice(prefix.length) || undefined;
}

export function closedNativeScoutFormat(
  names: readonly string[],
  canFinalize: boolean,
  finalizeFirst = false,
): StructuredOutputFormat {
  return {
    name: 'staged_read_selection',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['choice'],
      properties: {
        choice: {
          type: 'string',
          enum: [
            ...(canFinalize && finalizeFirst ? ['ready_to_finalize'] : []),
            ...names.map((name) => prefix + name),
            ...(canFinalize && !finalizeFirst ? ['ready_to_finalize'] : []),
            'needs_another_read',
          ],
        },
      },
    },
  };
}

export function closedNativeScoutChoice(value: unknown, canFinalize: boolean) {
  const tool = closedNativeScoutTool(value);
  if (tool) return { tool };
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    'choice' in value &&
    (value.choice === 'needs_another_read' || (canFinalize && value.choice === 'ready_to_finalize'))
  )
    return { decision: value.choice };
}
