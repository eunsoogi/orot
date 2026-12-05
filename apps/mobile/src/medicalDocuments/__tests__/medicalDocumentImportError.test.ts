import {
  MedicalDocumentImportError,
  normalizeMedicalDocumentImportError,
} from '../medicalDocumentImportError';
import { medicalDocumentImportErrorMessage } from '../medicalDocumentImportErrorMessage';

// Synthetic native rejections shaped like React Native promise errors with NSError userInfo.
function nativeRejection(code: string, userInfo?: unknown) {
  return Object.assign(new Error('synthetic native rejection'), {
    code,
    userInfo,
  });
}

test('keeps unread PDF page numbers from the native refusal and names them in the message', () => {
  const error = normalizeMedicalDocumentImportError(
    nativeRejection('PDF_PAGES_UNREADABLE', { unreadablePageNumbers: [2, 4] }),
  );

  expect(error).toBeInstanceOf(MedicalDocumentImportError);
  expect(error.code).toBe('PDF_PAGES_UNREADABLE');
  expect(error.unreadablePageNumbers).toEqual([2, 4]);
  expect(medicalDocumentImportErrorMessage(error)).toBe(
    '2, 4쪽의 글자를 읽지 못해 문서를 가져오지 않았어요. 그 쪽이 선명하게 스캔된 PDF를 다시 선택해 주세요.',
  );
});

test('shortens long unread page lists to the first five pages', () => {
  const error = new MedicalDocumentImportError(
    'PDF_PAGES_UNREADABLE',
    undefined,
    [1, 2, 3, 4, 5, 6, 7],
  );

  expect(medicalDocumentImportErrorMessage(error)).toMatch(
    /^1, 2, 3, 4, 5 외 2쪽의 글자를 읽지 못해/u,
  );
});

test('treats an unread-page refusal without valid page numbers as a generic import failure', () => {
  for (const userInfo of [
    undefined,
    { unreadablePageNumbers: [] },
    { unreadablePageNumbers: [0] },
    { unreadablePageNumbers: ['2'] },
  ]) {
    const error = normalizeMedicalDocumentImportError(
      nativeRejection('PDF_PAGES_UNREADABLE', userInfo),
    );
    expect(error.code).toBe('IMPORT_FAILED');
    expect(error.unreadablePageNumbers).toEqual([]);
  }
});

test('keeps the empty-document refusal and drops the retired scanned-PDF code', () => {
  expect(
    medicalDocumentImportErrorMessage(
      normalizeMedicalDocumentImportError(nativeRejection('EMPTY_DOCUMENT')),
    ),
  ).toBe('문서에서 가져올 텍스트가 없어요.');
  expect(
    normalizeMedicalDocumentImportError(
      nativeRejection('SCANNED_PDF_UNSUPPORTED'),
    ).code,
  ).toBe('IMPORT_FAILED');
});
