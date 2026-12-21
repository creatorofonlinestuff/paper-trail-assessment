import { expect, type APIRequestContext, type Page } from '@playwright/test';

export interface TeacherCredentials {
  displayName: string;
  username: string;
  email: string;
  password: string;
}

export function uniqueTeacher(): TeacherCredentials {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return {
    displayName: 'Audit Educator',
    username: `e2e_${suffix}`.slice(0, 24),
    email: `e2e.${suffix}@papertrail.test`,
    password: 'vX7#qLm2!pR9$wT4',
  };
}

export async function provisionTeacher(request: APIRequestContext, credentials: TeacherCredentials): Promise<void> {
  const response = await request.post('/api/auth/register', {
    data: {
      display_name: credentials.displayName,
      username: credentials.username,
      email: credentials.email,
      password: credentials.password,
    },
  });
  if (!response.ok() && response.status() !== 400) {
    throw new Error(`Could not provision the E2E teacher: ${response.status()} ${await response.text()}`);
  }
}

export async function signInThroughForm(page: Page, credentials: TeacherCredentials): Promise<void> {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Account login' }).click();
  await page.getByRole('textbox', { name: 'Username or email' }).fill(credentials.username);
  await page.getByRole('textbox', { name: 'Password' }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in across devices' }).click();
  await expect(page.getByRole('complementary', { name: 'Teacher workspace sidebar' })).toBeVisible({ timeout: 30_000 });
  const skipTour = page.getByRole('button', { name: 'Skip tour' });
  if (await skipTour.isVisible().catch(() => false)) await skipTour.click();
}

export async function signInNewTeacher(page: Page, request: APIRequestContext): Promise<TeacherCredentials> {
  const credentials = uniqueTeacher();
  await provisionTeacher(request, credentials);
  await signInThroughForm(page, credentials);
  return credentials;
}
