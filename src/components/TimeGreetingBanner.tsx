import { useEffect, useState } from 'react';
import { Clock3, Moon, Sun, Sunrise, Sunset } from 'lucide-react';
import { buildPersonalizedGreeting, formatClockBadge } from '../lib/timeGreeting';
import { activeAttemptKey, readLocalJson } from '../lib/storageUtils';

const GREETING_ICONS = {
  sunrise: Sunrise,
  sun: Sun,
  sunset: Sunset,
  moon: Moon,
} as const;

/**
 * Hydration-safe, phase-aware greeting banner.
 *
 * `now` starts as null so the first render is identical on server and client;
 * the clock is only read inside useEffect. The banner also picks up an open
 * attempt from local storage so the greeting reflects the app's actual state.
 */
export function TimeGreetingBanner({
  name,
  role,
  userId,
}: {
  name?: string;
  role?: 'teacher' | 'student';
  userId?: string;
}) {
  const [now, setNow] = useState<Date | null>(null);
  const [hasActivePaper, setHasActivePaper] = useState(false);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!userId) return;
    const check = () => setHasActivePaper(Boolean(readLocalJson(activeAttemptKey(userId))));
    check();
    const timer = window.setInterval(check, 15_000);
    return () => window.clearInterval(timer);
  }, [userId]);

  const greeting = now
    ? buildPersonalizedGreeting({
        name,
        role,
        hasActivePaper,
        hour: now.getHours(),
        minute: now.getMinutes(),
      })
    : null;
  const Icon = GREETING_ICONS[greeting?.iconKey || 'sunrise'];
  const clockText = now ? formatClockBadge(now) : '--:--:--';
  const progressPercent = Math.round((greeting?.dayProgress ?? 0) * 100);

  return (
    <section
      className={`dashboard-greeting greeting-accent-${greeting?.accent || 'day'}`}
      aria-label="Time-of-day greeting"
    >
      <div className="dashboard-greeting-copy">
        <span className="dashboard-greeting-icon" aria-hidden="true">
          <Icon size={17} />
        </span>
        <div className="dashboard-greeting-body">
          <div className="dashboard-greeting-line">
            <strong>{greeting?.fullSalutation || 'Welcome back'}</strong>
            {greeting && <span className="dashboard-greeting-phase">{greeting.phaseLabel}</span>}
          </div>
          <span className="dashboard-greeting-sub">
            {greeting ? greeting.headline : 'Your workspace is ready.'}
          </span>
          <span className="dashboard-greeting-context">
            {greeting ? greeting.subline : 'Here is where your day of teaching and learning picks up.'}
          </span>
          <span className="dashboard-day-arc" aria-hidden="true" title={`${progressPercent}% of the day`}>
            <span className="dashboard-day-arc-fill" style={{ width: `${progressPercent}%` }} />
          </span>
        </div>
      </div>
      <time
        className="dashboard-clock-badge"
        dateTime={now ? now.toISOString() : undefined}
        aria-label={now ? `Current local time ${clockText}` : 'Current local time loading'}
      >
        <Clock3 size={13} aria-hidden="true" />
        <span aria-hidden="true">{clockText}</span>
      </time>
    </section>
  );
}
