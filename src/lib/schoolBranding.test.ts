import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCHOOL_BRANDING,
  normalizeSchoolBranding,
  sanitizeSchoolLogoDataUrl,
  schoolMonogram,
} from './schoolBranding.ts';
import { generateFormattedAssessmentPdf } from './assessmentPdfExport.ts';

test('schoolMonogram extracts clean two-letter initials while ignoring articles', () => {
  assert.equal(schoolMonogram('Austin Preparatory Academy'), 'AP');
  assert.equal(schoolMonogram('School of Excellence'), 'SE');
  assert.equal(schoolMonogram('Beacon'), 'BE');
  assert.equal(schoolMonogram(''), 'PA');
});

test('normalizeSchoolBranding validates hex color, emblem ID, and safe base64 PNG/JPEG logos', () => {
  const cleaned = normalizeSchoolBranding({
    schoolName: '  Northside Collegiate High  ',
    departmentLine: 'STEM & Assessment Department',
    emblemId: 'compass_seal',
    accentHex: 'invalid',
    logoDataUrl: 'data:image/svg+xml,<svg><script>alert(1)</script></svg>',
    showGovernanceFooter: false,
  });

  assert.equal(cleaned.schoolName, 'Northside Collegiate High');
  assert.equal(cleaned.departmentLine, 'STEM & Assessment Department');
  assert.equal(cleaned.emblemId, 'compass_seal');
  assert.equal(cleaned.accentHex, DEFAULT_SCHOOL_BRANDING.accentHex);
  assert.equal(cleaned.logoDataUrl, '');
  assert.equal(cleaned.showGovernanceFooter, false);

  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal(sanitizeSchoolLogoDataUrl(validPng), validPng);
});

test('generateFormattedAssessmentPdf builds printable PDF bytes with custom school name & emblem', async () => {
  const { bytes, filename } = await generateFormattedAssessmentPdf(
    {
      title: 'Cellular Respiration Mastery Check',
      subject_name: 'Biology',
      grade: 'Grade 10',
      duration_minutes: 30,
      code: 'BIO30',
    },
    [
      {
        label: '1',
        prompt: 'Explain the role of ATP synthase across the inner mitochondrial membrane.',
        marks: 4,
        answer_key: 'Proton gradient drives oxidative phosphorylation.',
      },
    ],
    {
      preset: 'teacher_copy',
      institutionName: 'Westlake Magnet Academy',
      departmentLine: 'Department of Biological Sciences',
      emblemId: 'shield_crest',
      accentHex: '#1F4E5F',
      versionLabel: 'v2.1',
      showGovernanceFooter: true,
    },
  );

  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.byteLength > 1500);
  const headerAscii = new TextDecoder().decode(bytes.slice(0, 8));
  assert.equal(headerAscii.startsWith('%PDF-'), true);
  assert.match(filename, /cellular-respiration-mastery-check-teacher-copy\.pdf$/);
});
