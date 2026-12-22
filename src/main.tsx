import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { applyPrintMode, printModeFromSearch } from './lib/print/printMode';
import { shouldReloadForPreloadError } from './lib/preloadRecovery';
import 'katex/dist/katex.min.css';
import './styles.css';

const requestedPrintMode = printModeFromSearch(window.location.search);
if (requestedPrintMode) applyPrintMode(requestedPrintMode);

window.addEventListener('vite:preloadError', (event) => {
  const error = (event as { payload?: unknown }).payload;
  if (!shouldReloadForPreloadError(error, window.sessionStorage)) return;
  event.preventDefault();
  window.location.reload();
});

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

window.gm_authFailure = () => {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
};

const originalConsoleError = console.error;
console.error = (...args: unknown[]) => {
  const joined = args.map((arg) => (typeof arg === 'string' ? arg : String((arg as any)?.message || arg))).join(' ');
  if (/OverQuotaMapError|QuotaExceededError|Google Maps JavaScript API error/i.test(joined)) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
  originalConsoleError.apply(console, args);
};

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary scope="root">
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
