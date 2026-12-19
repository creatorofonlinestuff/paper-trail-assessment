package com.papertrail.lockdown;

import java.util.List;
import java.util.Set;

/** Per-exam lockdown policy for the Papertrail kiosk. */
public record LockdownPolicy(
        Set<String> allowedApps,
        List<String> allowedUserAgentPrefixes,
        long tokenMaxAgeSeconds,
        int maxFocusWarnings) {

    public LockdownPolicy {
        allowedApps = allowedApps == null ? Set.of() : Set.copyOf(allowedApps);
        allowedUserAgentPrefixes = allowedUserAgentPrefixes == null ? List.of() : List.copyOf(allowedUserAgentPrefixes);
        tokenMaxAgeSeconds = tokenMaxAgeSeconds <= 0 ? DeviceHandshake.DEFAULT_MAX_AGE_SECONDS : tokenMaxAgeSeconds;
        maxFocusWarnings = maxFocusWarnings <= 0 ? 3 : maxFocusWarnings;
    }

    public static LockdownPolicy defaults() {
        return new LockdownPolicy(Set.of("papertrail-lockdown"), List.of("PapertrailLockdown/"), 120, 3);
    }
}
