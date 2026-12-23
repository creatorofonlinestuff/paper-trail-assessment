import { createClient } from '@supabase/supabase-js';
import { createDemoClient } from './demoSupabase';

const env = (import.meta as any).env || {};
const supabaseUrl: string | undefined = env.VITE_SUPABASE_URL;
const supabaseKey: string | undefined = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(supabaseUrl && supabaseKey && !supabaseUrl.includes('your-project'));

const sandboxRequested =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('sandbox') === '1';
const sandboxRoleParam =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('as') : null;

export const demoMode = !configured || sandboxRequested;

async function authFetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}) {
  const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url || '';
  if (!requestUrl.includes('/auth/v1/')) return fetch(input, init);
  const controller = new AbortController();
  const sourceSignal = init.signal;
  const abortFromSource = () => controller.abort(sourceSignal?.reason);
  if (sourceSignal?.aborted) abortFromSource();
  else sourceSignal?.addEventListener('abort', abortFromSource, { once: true });
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && !sourceSignal?.aborted) {
      throw new Error('The sign-in service did not respond. Check your connection and try again.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    sourceSignal?.removeEventListener('abort', abortFromSource);
  }
}

export const sb: any = demoMode
  ? createDemoClient({
      initialRole:
        sandboxRequested && (sandboxRoleParam === 'teacher' || sandboxRoleParam === 'student')
          ? sandboxRoleParam
          : undefined,
    })
  : createClient(supabaseUrl!, supabaseKey!, { global: { fetch: authFetchWithTimeout } });
