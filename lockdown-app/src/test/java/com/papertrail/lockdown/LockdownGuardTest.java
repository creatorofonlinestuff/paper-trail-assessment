package com.papertrail.lockdown;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LockdownGuardTest {
    private final LockdownGuard guard = new LockdownGuard(new LockdownPolicy(null, null, 120, 3));

    @Test
    void allowsAFullscreenStudentUnderTheExitLimit() {
        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(true, 1, 0, false));
        assertTrue(decision.allowed());
        assertFalse(decision.locked());
        assertEquals(1, decision.activeStrikes());
        assertTrue(decision.badge().contains("1 exit"));
    }

    @Test
    void locksAtTheFocusExitLimit() {
        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(true, 3, 0, false));
        assertFalse(decision.allowed());
        assertTrue(decision.locked());
        assertEquals(3, decision.activeStrikes());
        assertTrue(decision.reason().contains("teacher"));
    }

    @Test
    void pardonedExitsDoNotCount() {
        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(true, 4, 2, false));
        assertTrue(decision.allowed());
        assertEquals(2, decision.activeStrikes());
    }

    @Test
    void aProctorLockAlwaysWins() {
        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(true, 0, 0, true));
        assertFalse(decision.allowed());
        assertTrue(decision.locked());
        assertTrue(decision.reason().contains("teacher"));
    }

    @Test
    void leavingFullscreenIsFlaggedButDoesNotLock() {
        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(false, 0, 0, false));
        assertTrue(decision.allowed());
        assertTrue(decision.requiresFullscreen());
        assertTrue(decision.badge().contains("Fullscreen"));
    }
}
