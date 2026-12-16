import app, { startServer } from '../server.js';

let initialized = false;
let initError = null;

export default async function handler(req, res) {
  if (!initialized) {
    try {
      await startServer();
      initialized = true;
      initError = null;
    } catch (error) {
      initError = error;
    }
  }

  if (!initialized) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: 'Papertrail database is unavailable. Check POSTGRES_URL or DATABASE_URL.',
        detail: String(initError?.message || initError || 'Database initialization failed.'),
      }),
    );
    return;
  }

  return app(req, res);
}
