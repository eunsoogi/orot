import { conversationToolDescriptions } from './conversationToolDeclarations';

/**
 * Wire declarations of the canonical Conversation read tools after
 * local-health-context, in the order of `conversationToolDeclarations`
 * (#1131, #3895). Every Live call registers them, and a request that binds no
 * reader for one lists it from here. The call's consent version limits only
 * what a read returns. This module imports only the shared descriptions, so the
 * native attestation generator can load it. A Jest drift test proves each entry equals the stock
 * Conversation declaration; never edit one without its stock tool.
 */
export const conversationReadDeclarations = Object.freeze([
  {
    name: 'local-personal-records',
    sourceKind: 'personal_record',
    description: conversationToolDescriptions['local-personal-records'],
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
        },
        view: {
          type: 'string',
          enum: ['health_overview'],
          description:
            'Use for a bounded recent overview across medications, doses, measurements, activity, sleep, symptoms and recording transcripts instead of relevance ranking of individual records.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'local-reviewed-memory',
    sourceKind: 'reviewed_memory',
    description: conversationToolDescriptions['local-reviewed-memory'],
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'local-medical-documents',
    sourceKind: 'personal_record',
    description: conversationToolDescriptions['local-medical-documents'],
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'local-generated-artifacts',
    sourceKind: 'generated_artifact',
    description: conversationToolDescriptions['local-generated-artifacts'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: {
          type: 'string',
        },
        cursor: {
          type: 'string',
        },
      },
    },
  },
  {
    name: 'local-conversation-artifacts',
    sourceKind: 'generated_artifact',
    description: conversationToolDescriptions['local-conversation-artifacts'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: {
          type: 'string',
        },
        cursor: {
          type: 'string',
        },
      },
    },
  },
  {
    name: 'local-research-artifacts',
    sourceKind: 'generated_artifact',
    description: conversationToolDescriptions['local-research-artifacts'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: {
          type: 'string',
        },
        cursor: {
          type: 'string',
        },
      },
    },
  },
  {
    name: 'artifact-personal-source',
    sourceKind: 'personal_record',
    description: conversationToolDescriptions['artifact-personal-source'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['evidenceId'],
      properties: {
        evidenceId: {
          type: 'string',
          description: 'A disclosed source ID: e followed by 1 to 12 digits.',
        },
      },
    },
  },
  {
    name: 'artifact-reviewed-memory-source',
    sourceKind: 'reviewed_memory',
    description:
      conversationToolDescriptions['artifact-reviewed-memory-source'],
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['evidenceId'],
      properties: {
        evidenceId: {
          type: 'string',
          description: 'A disclosed source ID: e followed by 1 to 12 digits.',
        },
      },
    },
  },
  {
    name: 'local-saved-recording-transcript',
    sourceKind: 'personal_record',
    description:
      conversationToolDescriptions['local-saved-recording-transcript'],
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: {
          type: 'string',
          description: 'What to find in the transcript.',
        },
        title: {
          type: 'string',
          description: 'Title words the user said.',
        },
        recordedAt: {
          type: 'string',
          description:
            'today, yesterday, YYYY, YYYY-MM, YYYY-MM-DD or the recordedAt of a candidate, only as precise as the user said. Omit other relative dates.',
        },
        visit: {
          type: 'string',
          description: 'Clinic or visit reason the user said.',
        },
      },
      additionalProperties: false,
    },
  },
] as const);
