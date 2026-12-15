'use strict';

function parsedToolResult(message) {
  if (typeof message.result !== 'string') return message.result;
  try {
    return JSON.parse(message.result);
  } catch {
    return undefined;
  }
}

// Resolve only references actually returned by tools against the current task's
// evidence. Never fill missing records from the fixture or accept an unsearched
// user-message item as a tool result; runtime provenance validation stays intact.
function currentTaskEvidence(request) {
  const prefix = 'Available evidence: ';
  const line = request.messages
    .filter((message) => message.role === 'user' && typeof message.content === 'string')
    .flatMap((message) => message.content.split('\n'))
    .find((value) => value.startsWith(prefix));
  const current = line ? JSON.parse(line.slice(prefix.length)) : [];
  return Array.isArray(current) ? current : [];
}

function evidenceFromRequest(request) {
  const items = currentTaskEvidence(request);
  return request.messages.flatMap((message) => {
    if (message.role !== 'tool') return [];
    const result = parsedToolResult(message);
    if (Array.isArray(result?.items)) return result.items;
    if (result?.contentLocation !== 'current_task_messages' || !Array.isArray(result.evidenceIds)) {
      return [];
    }
    return result.evidenceIds.map((id) => {
      const matches = items.filter((item) => item.evidenceId === id);
      if (matches.length !== 1) {
        throw new Error('A tool evidence reference must resolve to one current task item.');
      }
      return matches[0];
    });
  });
}

function appointmentContextFromRequest(request) {
  const prefix = 'Appointment and user context: ';
  const content = request.messages.find(
    (message) => message.role === 'user' && message.content?.includes(prefix),
  )?.content;
  const contextLine = content?.split('\n').find((line) => line.startsWith(prefix));
  if (contextLine) return JSON.parse(contextLine.slice(prefix.length));

  // A mandatory initial read gets the compact Visit request, not the final-answer prompt.
  const [system, user] = request.messages;
  if (
    request.messages.length === 2 &&
    system.role === 'system' &&
    user.role === 'user' &&
    request.tools?.length
  ) {
    const lookup = JSON.parse(user.content);
    if (
      lookup &&
      Object.keys(lookup).length === 2 &&
      typeof lookup.request === 'string' &&
      lookup.appointmentContext &&
      typeof lookup.appointmentContext === 'object' &&
      !Array.isArray(lookup.appointmentContext)
    ) {
      return lookup.appointmentContext;
    }
  }
  throw new Error('The model request omitted the appointment context.');
}

function isFinalizationRequest(request) {
  return request.messages.some(
    (message) =>
      message.role === 'system' &&
      message.content?.startsWith('Decide if the supplied evidence supports a bounded answer') &&
      message.content?.includes('{"decision":"ready_to_finalize"}'),
  );
}

function resolveFinalizedEvidence(request, ids) {
  const current = currentTaskEvidence(request);
  return ids.map((id) => {
    const matches = current.filter((item) => item.evidenceId === id);
    if (matches.length !== 1) throw new Error('A finalized evidence reference is not current.');
    return matches[0];
  });
}

module.exports = {
  parsedToolResult,
  evidenceFromRequest,
  appointmentContextFromRequest,
  isFinalizationRequest,
  resolveFinalizedEvidence,
};
