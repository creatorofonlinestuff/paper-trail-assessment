import { useEffect, useState } from 'react';
import { Clock3, Moon, Sun, Sunrise, Sunset } from 'lucide-react';
import { formatClockBadge, resolveTimeGreeting, timeOfDayIconKey } from '../lib/timeGreeting';

const GREETING_ICONS = {
  sunrise: Sunrise,
  sun: Sun,
  sunset: Sunset,
  moon: Moon,
} as const;

/**
 * Hydration-safe greeting banner.
 *
 * `now` starts as null so the very first render (server or client) is identical;
 * the real clock is only read inside useEffect after mount. That keeps SSR and
 * client markup in sync even when the server timezone differs from the browser.
 */
export function TimeGreetingBanner({ name }: { name?: string }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const greeting = now ? resolveTimeGreeting(now.getHours(), now.getMinutes()) : null;
  const Icon = GREETING_ICONS[timeOfDayIconKey(greeting || 'Good morning')];
  const firstName = String(name || '').trim().split(/\s+/)[0] || '';
  const clockText = now ? formatClockBadge(now) : '--:--:--';

  return (
    <section className="dashboard-greeting" aria-label="Time-of-day greeting">
      <div className="dashboard-greeting-copy">
        <span className="dashboard-greeting-icon" aria-hidden="true">
          <Icon size={17} />
        </span>
        <div>
          <strong>
            {greeting || 'Welcome back'}
            {greeting && firstName ? `, ${firstName}` : ''}
          </strong>
          <span className="dashboard-greeting-sub">
            {greeting ? 'Here is where your day of teaching and learning picks up.' : 'Your workspace is ready.'}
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
