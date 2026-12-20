package edu.papertrail.psychometrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class IrtTest {
    private static final double[][] DISCRIMINATIONS = {
        {1.0, 0.3}, {0.8, -0.4}, {1.2, 0.5}, {0.9, 0.9}, {0.6, -0.8}, {1.1, 0.1},
    };
    private static final double[] INTERCEPTS = {-0.5, 0.2, 0.8, -1.1, 0.4, 0.1};
    private static final double[] GUESSES = {0, 0, 0, 0, 0.2, 0.15};
    private static final boolean[] CORRECT = {true, false, true, true, false, true};

    @Test
    void oneAndTwoParameterModelsPassThroughDifficulty() {
        assertEquals(0.5, Irt.probability1Pl(0.4, 0.4), 1e-12);
        assertEquals(0.5, Irt.probability2Pl(0.4, 1.3, 0.4), 1e-12);
        assertTrue(Irt.probability2Pl(1.0, 1.3, 0.4) > Irt.probability2Pl(0.0, 1.3, 0.4));
    }

    @Test
    void guessingIsClampedAndInformationIsNonNegative() {
        double low = Irt.probability3Pl(-4, 1.0, 0, -2.0);
        double high = Irt.probability3Pl(-4, 1.0, 0, 9.0);
        assertTrue(low >= 0);
        assertTrue(high <= 0.499 + 0.5 + 1e-9);
        assertTrue(Irt.itemInformation(0.0, 1.2, 0.0, 0.2) > Irt.itemInformation(3.0, 1.2, 0.0, 0.2));
    }

    @Test
    void mirtMapConvergesWithSymmetricFisherAndFiniteStandardErrors() {
        Irt.MirtResult result = Irt.mirtAbilityMap(
                DISCRIMINATIONS, INTERCEPTS, GUESSES, CORRECT, new double[]{0, 0}, new double[]{1, 1});
        assertTrue(result.converged());
        assertTrue(result.iterations() <= 60);
        assertEquals(result.fisherInformation()[0][1], result.fisherInformation()[1][0], 1e-12);
        assertTrue(result.standardErrors()[0] > 0 && result.standardErrors()[0] < 3);
        assertTrue(result.standardErrors()[1] > 0 && result.standardErrors()[1] < 3);
    }

    @Test
    void perfectPatternRaisesAbility() {
        boolean[] allCorrect = {true, true, true, true, true, true};
        boolean[] noneCorrect = {false, false, false, false, false, false};
        Irt.MirtResult high = Irt.mirtAbilityMap(DISCRIMINATIONS, INTERCEPTS, GUESSES, allCorrect, new double[]{0, 0}, new double[]{1, 1});
        Irt.MirtResult low = Irt.mirtAbilityMap(DISCRIMINATIONS, INTERCEPTS, GUESSES, noneCorrect, new double[]{0, 0}, new double[]{1, 1});
        assertTrue(high.theta()[0] > 0);
        assertTrue(low.theta()[0] < 0);
        assertFalse(high.posteriorLogLikelihood() < low.posteriorLogLikelihood());
    }
}
