/** Keep chart aggregation and selected-source retention on one sensor identity. */
export const quantitySensorSourceSql = `COALESCE(json_extract(r.payload_json, '$.provenance.source.sourceIdentifier'),
                   json_extract(r.payload_json, '$.provenance.origin')) || ':' ||
          COALESCE(json_extract(r.payload_json, '$.provenance.source.productType'),
                   json_extract(r.payload_json, '$.provenance.source.device.model'), '')`;
