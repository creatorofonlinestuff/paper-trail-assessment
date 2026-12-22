import { expect, test } from '@playwright/test';

interface PdfProbe {
  filename: string;
  length: number;
  header: string;
}

test('student and teacher PDFs generate in the browser through the real jsPDF chunk', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));

  await page.goto('/?preview=next-tier');
  await page.getByRole('tab', { name: 'Stimulus document' }).waitFor();

  const generate = (preset: 'student_copy' | 'teacher_copy') =>
    page.evaluate(async (presetId): Promise<PdfProbe> => {
      const modulePath = '/src/lib/assessmentPdfExport.ts';
      const mod: any = await import(/* @vite-ignore */ modulePath);
      const result = await mod.generateFormattedAssessmentPdf(
        {
          title: 'E2E PDF Export',
          subject_name: 'Mathematics',
          grade: 'MYP 4',
          duration_minutes: 45,
          total_marks: 4,
          code: 'E2E-PDF',
        },
        [
          {
            id: 'q1',
            label: '1(a)',
            prompt: 'Solve $x^2 = 4$ and justify each step.',
            marks: 2,
            question_type: 'short',
            answer_key: '$x = \\pm 2$',
            criteria: [],
          },
          {
            id: 'q2',
            label: '1(b)',
            prompt: 'Complete the table and describe the pattern.',
            marks: 2,
            question_type: 'short',
            answer_key: 'The pattern adds 2 each time.',
            criteria: [],
          },
        ],
        { preset: presetId, authorName: 'E2E Examiner' },
      );
      const bytes: Uint8Array = result.bytes;
      return {
        filename: result.filename,
        length: bytes.length,
        header: new TextDecoder().decode(bytes.slice(0, 5)),
      };
    }, preset);

  const student = await generate('student_copy');
  expect(student.header).toBe('%PDF-');
  expect(student.length).toBeGreaterThan(1_000);
  expect(student.filename).toMatch(/\.pdf$/i);

  const teacher = await generate('teacher_copy');
  expect(teacher.header).toBe('%PDF-');
  expect(teacher.length).toBeGreaterThan(1_000);
  expect(teacher.filename).toMatch(/\.pdf$/i);

  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
});
