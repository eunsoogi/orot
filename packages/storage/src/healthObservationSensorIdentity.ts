/** Use the actual source identifier and device type for sensor identity,
 * never a display-only name. Callers select a fixed payload column alias.
 */
export function healthObservationSensorIdentitySql(
  payloadColumn: 'payload_json' | 'r.payload_json',
) {
  return `COALESCE(json_extract(${payloadColumn}, '$.provenance.source.sourceIdentifier'),
                   json_extract(${payloadColumn}, '$.provenance.origin')) || ':' ||
          COALESCE(json_extract(${payloadColumn}, '$.provenance.source.productType'),
                   json_extract(${payloadColumn}, '$.provenance.source.device.model'), '')`;
}
