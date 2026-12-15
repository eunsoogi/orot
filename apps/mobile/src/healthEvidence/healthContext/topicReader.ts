import type { HealthContextReader } from './reader';
import type { HealthContextTrace } from './trace';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
} from './types';

/** Per-topic reports of one tool call, in the requested topic order. */
export type HealthContextTopicReader = (
  window: HealthContextWindow,
  topics: readonly HealthContextTopic[],
  signal?: AbortSignal,
  trace?: HealthContextTrace,
) => Promise<readonly HealthContextReport[]>;

// Only readers that can prove one shared read for several topics register this
// capability. Every other reader keeps one call per topic.
const topicReaders = new WeakMap<
  HealthContextReader,
  HealthContextTopicReader
>();

/** Attach the several-topic form of a reader or of a wrapper that forwards to one. */
export function registerHealthContextTopicReader(
  read: HealthContextReader,
  topicRead: HealthContextTopicReader,
) {
  topicReaders.set(read, topicRead);
  return read;
}

/** The registered several-topic form, or undefined for a reader without one. */
export function healthContextTopicReader(
  read: HealthContextReader,
): HealthContextTopicReader | undefined {
  return topicReaders.get(read);
}

/** Read the topics through the shared read when the reader has one, otherwise one call per topic. */
export async function readHealthContextTopics(
  read: HealthContextReader,
  ...[window, topics, signal, trace]: Parameters<HealthContextTopicReader>
): Promise<readonly HealthContextReport[]> {
  const topicRead = topicReaders.get(read);
  if (topicRead) return topicRead(window, topics, signal, trace);
  const reports: HealthContextReport[] = [];
  for (const topic of topics)
    reports.push(await read(window, [topic], signal, trace));
  return reports;
}
