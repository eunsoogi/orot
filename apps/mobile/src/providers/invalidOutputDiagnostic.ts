import type { Outcome } from './diagnosticTypes';

const known: Readonly<Record<string, Outcome>> = {
  'The task responder returned malformed structured output.': 'task_json',
  'The task requires a source-kind lookup before its final answer.':
    'task_required_source',
  'The allowlisted evidence search did not produce valid current evidence.':
    'task_read_rejected',
  'The read selection was invalid.': 'staged_scout_rejected',
  'The task responder returned an invalid envelope: consulted_shape.':
    'staged_consulted_writer_shape',
  'The model did not call the chosen read.': 'staged_read_not_chosen',
  'The model did not perform the required evidence lookup.':
    'task_required_lookup',
  'The model must request evidence through a provider tool call.':
    'task_tool_protocol',
  'An evidence-independent response must not claim source citations.':
    'task_independent_citations',
  'The task responder returned an invalid envelope: json.':
    'task_envelope_json',
  'The task responder returned an invalid envelope: object.':
    'task_envelope_object',
  'The task responder returned an invalid envelope: type.':
    'task_envelope_type',
  'The task responder returned an invalid envelope: citations.':
    'task_envelope_citations',
  'The task responder returned an invalid envelope: value.':
    'task_envelope_value',
  'The task responder returned an invalid envelope: fields.':
    'task_envelope_fields',
  'The task responder returned an invalid envelope: need.':
    'task_envelope_need',
  'The result cited evidence outside the current validated evidence set.':
    'task_citations',
  'The task result did not pass local validation.': 'task_schema',
  'The selected model returned an incomplete or unsupported response.':
    'task_incomplete',
};

/** Map exact evidence-policy reasons to fixed tokens; never send free-form task text to native. */
export function invalidOutputDiagnostic(reason?: string): Outcome {
  return reason && Object.hasOwn(known, reason) ? known[reason]! : 'other';
}
