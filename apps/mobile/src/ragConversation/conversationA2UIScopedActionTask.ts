import type { TaskResponderContract } from '@orot/agent-runtime';
import { allowsOrdinaryA2UI } from './conversationA2UIPresentation';
import { normalizeA2UIObjectFrames } from './conversationA2UIReplacementTask';
import {
  bindConversationA2UIScopedActions,
  projectConversationA2UIScopedActions,
  scopedA2UIConversationAction,
} from './conversationA2UIScopedAction';
import type { GroundedRagAnswer } from './task';
import { isObject } from './taskHistory';

const scopedActionPromptGuidance = ` Up to four native Buttons may emit a scoped follow-up action in one final createSurface without a data model. Bind each Button child to a distinct short exact accepted Text line and its action to {"event":{"name":"${scopedA2UIConversationAction}","context":{}}}. No arbitrary actions, URLs, or data-model uploads.`;

/** Admit explicitly allowlisted scoped follow-up Buttons on fresh v73 ordinary
 * replies while preserving prior task contracts and exact plain-prose fallback. */
export function withConversationA2UIScopedAction(
  previous: TaskResponderContract<GroundedRagAnswer>,
  version = '73',
): TaskResponderContract<GroundedRagAnswer> {
  return {
    ...previous,
    taskVersion: version,
    createResultSchema(input, jsonPrompt) {
      const schema =
        previous.createResultSchema?.(input, jsonPrompt) ??
        previous.resultSchema;
      if (!allowsOrdinaryA2UI(input) || !isObject(schema.properties))
        return schema;
      const frames = schema.properties.a2uiFrames;
      if (!isObject(frames) || typeof frames.description !== 'string')
        return schema;
      return {
        ...schema,
        properties: {
          ...schema.properties,
          a2uiFrames: {
            ...frames,
            description: frames.description + scopedActionPromptGuidance,
          },
        },
      };
    },
    validateResult(value, input, boundCitations) {
      const normalized = allowsOrdinaryA2UI(input)
        ? normalizeA2UIObjectFrames(value)
        : value;
      const ordinary = previous.validateResult(
        normalized,
        input,
        boundCitations,
      );
      if (
        ordinary.status !== 'valid' ||
        ordinary.value.answerKind !== 'conversation' ||
        ordinary.value.a2uiPresentation ||
        !allowsOrdinaryA2UI(input) ||
        !isObject(normalized)
      )
        return ordinary;
      const projected = projectConversationA2UIScopedActions(
        normalized.a2uiFrames,
      );
      if (!projected) return ordinary;
      const validated = previous.validateResult(
        { ...normalized, a2uiFrames: projected.frames },
        input,
        boundCitations,
      );
      if (
        validated.status !== 'valid' ||
        validated.value.answerKind !== 'conversation' ||
        !validated.value.a2uiPresentation ||
        validated.value.a2uiLocalDraft ||
        validated.value.answer !== ordinary.value.answer ||
        !bindConversationA2UIScopedActions(
          validated.value.a2uiPresentation,
          projected.actions,
        )
      )
        return ordinary;
      return validated;
    },
  };
}
