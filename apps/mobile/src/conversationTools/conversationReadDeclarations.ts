/**
 * Wire declarations of the canonical Conversation read tools after
 * local-health-context, in the order of `conversationToolDeclarations`
 * (#1131, #3895). Every Live call registers them, and a request that binds no
 * reader for one lists it from here. The call's consent version limits only
 * what a read returns. This module stays import-free so the native attestation
 * generator can load it. A Jest drift test proves each entry equals the stock
 * Conversation declaration; never edit one without its stock tool.
 */
export const conversationReadDeclarations = Object.freeze([
  {
    name: 'local-personal-records',
    sourceKind: 'personal_record',
    description:
      'Search local medication registrations and doses, health measurements, activity, sleep, symptoms, visits, transcripts and user-entered historical health notes. Transcripts or photos are not prerequisites. Imported medical documents such as checkup results are searched when the query names their topic, test or title. Each document excerpt is a medical_document object giving its title, the user-confirmed examDate or examDateStatus unknown, importedAt, and the excerpt lines. For a general health summary choose view=health_overview to retrieve bounded recent facts across health topics in one read. Otherwise specify the desired record types in query for relevance ranking. A partial result never establishes that omitted records do not exist.',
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
    description:
      'Search current, reviewed local memory relevant to the question.',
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
    description:
      'Read medical documents the user imported, such as checkup results and photographed or scanned reports. Unlike the personal-record search, the query does not need to contain words from the document: it returns one excerpt from each imported document first (up to 8 excerpts), ordered by the query and then by exam date. For a disease possibility report call it once alongside the health records, and when the user asks about their imported documents. Each excerpt is a medical_document object giving its title, the user-confirmed examDate or examDateStatus unknown, importedAt, and the excerpt lines. An excerpt whose examDateStatus is unknown is date-unknown evidence: present it separately as date unknown, never place it inside a period, and never use it in a period figure, average, comparison or trend. A date printed in the excerpt text is document text, not a confirmed exam date. When you use an imported medical document, name its title and exam date; if examDateStatus is unknown say the exam date is unconfirmed and never use importedAt as the exam date. Copy document values and units exactly, do not estimate values the document does not state, and do not diagnose from the document. Report document limits listed in search coverage gaps.',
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
    description:
      'Find previously saved AI summaries, daily reports, or disease possibilities. These are historical generated interpretations, not verified medical facts. Use the returned continuation token to inspect older pages.',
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
    description:
      'Search previous saved AI conversations. Their answers are historical generated interpretations, not verified medical facts. Use the continuation token for older results.',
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
    description:
      'Search previously retained public research snapshots. Publication entries contain citation metadata only; web explanations are generated historical text, not original passages or verified clinical facts. Use the continuation token to inspect older results.',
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
    description:
      'Follow a source evidenceId disclosed by a saved AI result. The original source is revalidated before it is returned.',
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
      'Follow a source evidenceId disclosed by a saved AI result. The original source is revalidated before it is returned.',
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
      'Read the transcript of one saved recording the user names. Pass every detail the user said in the first call. saved_recording_candidate items mean several recordings matched and none was read: never choose one or call again; ask the user which one by title and time, and after the answer call with its title and recordedAt. An unavailable result means the recording is missing, deleted or has no transcript: say it is unavailable, not empty. Captions of this conversation or call are not saved recordings.',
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
