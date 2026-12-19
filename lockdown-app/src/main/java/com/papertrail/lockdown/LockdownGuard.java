package com.papertrail.lockdown;

/**
 * Deterministic lockdown state machine.
 *
 * The guard never talks to the browser directly so it can be unit tested:
 * it receives signals (fullscreen, focus exits, proctor lock) and decides
 * whether the attempt may continue.
 */
public final class LockdownGuard {

    public record Signals(
            boolean fullscreen,
            int focusLosses,
            int focusLossPardoned,
            boolean proctorLocked) {}

    public record Decision(
            boolean allowed,
            boolean locked,
            boolean requiresFullscreen,
            int activeStrikes,
            String badge,
            String reason) {}

    private final LockdownPolicy policy;

    public LockdownGuard(LockdownPolicy policy) {
        this.policy = policy == null ? LockdownPolicy.defaults() : policy;
    }

    public Decision evaluate(Signals signals) {
        Signals s = signals == null ? new Signals(false, 0, 0, false) : signals;
        int strikes = Math.max(0, s.focusLosses() - Math.max(0, s.focusLossPardoned()));
        boolean locked = s.proctorLocked() || strikes >= policy.maxFocusWarnings();

        if (locked) {
            String reason = s.proctorLocked()
                    ? "Attempt is locked until a teacher unlocks it."
                    : "Focus exit limit reached (" + strikes + "/" + policy.maxFocusWarnings() + "). A teacher must unlock this attempt.";
            return new Decision(false, true, true, strikes, "LOCKED · " + strikes + " exits", reason);
        }
        if (!s.fullscreen()) {
            return new Decision(
                    true,
                    false,
                    true,
                    strikes,
                    strikes > 0 ? "Fullscreen required · " + strikes + " exit(s)" : "Fullscreen required",
                    "Return to fullscreen to keep the exam in lockdown.");
        }
        return new Decision(
                true,
                false,
                true,
                strikes,
                strikes > 0 ? "Kiosk active · " + strikes + " exit(s)" : "Kiosk active",
                "Papertrail Lockdown is active.");
    }
}
