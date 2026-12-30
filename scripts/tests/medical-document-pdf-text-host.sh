#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
orot_test_root="$(mktemp -d "${TMPDIR:-/tmp}/orot-medical-pdf-text.XXXXXX")"
trap 'rm -rf "$orot_test_root"' EXIT

# Compile the production extractor with synthetic PDFs. Real Vision reads two of the pages, and the
# first request on a Mac may compile the recognition model, so the last line shows the time.
xcrun swiftc -parse-as-library -warnings-as-errors \
  "$repository_root/apps/mobile/ios/OrotMobile/MedicalDocumentTextExtractor.swift" \
  "$repository_root/apps/mobile/ios/OrotMobile/MedicalDocumentTextRecognition.swift" \
  "$repository_root/scripts/tests/MedicalDocumentPDFTextHostRegression.swift" \
  -o "$orot_test_root/medical-document-pdf-text"

"$orot_test_root/medical-document-pdf-text"
echo "medical-document-pdf-text: ${SECONDS}s"
