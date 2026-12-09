import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  humanizeDocumentTitle,
  parseZipArchiveBatch,
  validateZipEntryPath,
} from './zipBatchImporter';

test('validateZipEntryPath blocks zip-slip traversal, absolute paths, and excessive depth', () => {
  assert.equal(validateZipEntryPath('../../etc/passwd').ok, false);
  assert.equal(validateZipEntryPath('/etc/shadow').ok, false);
  assert.equal(validateZipEntryPath('C:\\Windows\\system32\\cmd.exe').ok, false);
  assert.equal(validateZipEntryPath('a/b/c/d/e/f/g/h/i/file.pdf').ok, false);
  assert.equal(validateZipEntryPath('bad\0name.pdf').ok, false);

  const ok = validateZipEntryPath('Biology/Past Papers/2023_Paper_2.pdf');
  assert.equal(ok.ok, true);
});

test('parseZipArchiveBatch extracts valid resources, blocks executables, deduplicates, and pairs mark schemes', async () => {
  const zip = new JSZip();
  zip.file('Biology/Syllabus/IGCSE_Biology_Syllabus_2026.txt', '3.1 Diffusion\n3.2 Osmosis\n3.3 Active transport');
  zip.file('Biology/Past Papers/2023_Paper_2.pdf', 'PDF_DATA_PAPER_2_2023');
  zip.file('Biology/Mark Schemes/2023_Paper_2_MS.pdf', 'PDF_DATA_MS_2_2023');
  zip.file('Biology/Notes/Osmosis_Notes.md', '# Osmosis\nWater moves down a water potential gradient.');
  zip.file('Biology/Notes/Osmosis_Notes_copy.md', '# Osmosis\nWater moves down a water potential gradient.');
  zip.file('malware/payload.exe', 'MZ_FAKE_EXEC');
  zip.file('__MACOSX/._2023_Paper_2.pdf', 'appledouble');

  const buf = await zip.generateAsync({ type: 'uint8array' });
  const result = await parseZipArchiveBatch({
    archiveName: 'biology-unit-3.zip',
    data: buf,
    fallbackSubject: 'Biology',
  });

  // 5 real files accepted, 1 .exe rejected, 1 __MACOSX silently skipped
  assert.equal(result.entries.length, 5);
  assert.equal(result.rejected.length, 1);
  assert.match(result.rejected[0].reason, /executable/i);

  // Duplicate detection
  assert.equal(result.duplicateCount, 1);
  const dup = result.entries.find((e) => e.safeFilename.includes('copy'));
  assert.equal(dup?.isDuplicate, true);
  assert.equal(dup?.selected, false);

  // Past Paper <-> Mark Scheme pairing
  assert.equal(result.pairedCount, 1);
  const paper = result.entries.find((e) => e.category === 'question_paper');
  const ms = result.entries.find((e) => e.category === 'mark_scheme');
  assert.ok(paper && ms);
  assert.equal(paper.linkedMarkSchemeId, ms.id);

  // Plain text extraction
  const syl = result.entries.find((e) => e.category === 'syllabus');
  assert.match(syl?.extractedText || '', /Osmosis/);
});

test('humanizeDocumentTitle preserves academic acronyms and cleans separators', () => {
  assert.equal(
    humanizeDocumentTitle('2023_IGCSE_biology-paper_2_MS.pdf'),
    '2023 IGCSE Biology Paper 2 MS',
  );
});
