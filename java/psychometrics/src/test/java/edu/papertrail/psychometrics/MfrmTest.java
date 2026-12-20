package edu.papertrail.psychometrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class MfrmTest {
    private static List<Mfrm.FacetRecord> records() {
        List<Mfrm.FacetRecord> records = new ArrayList<>();
        records.add(new Mfrm.FacetRecord("s1", "t1", "r1", 1));
        records.add(new Mfrm.FacetRecord("s1", "t2", "r2", 0));
        records.add(new Mfrm.FacetRecord("s1", "t3", "r3", 1));
        records.add(new Mfrm.FacetRecord("s2", "t1", "r2", 1));
        records.add(new Mfrm.FacetRecord("s2", "t2", "r3", 1));
        records.add(new Mfrm.FacetRecord("s2", "t3", "r1", 0));
        records.add(new Mfrm.FacetRecord("s3", "t1", "r3", 0));
        records.add(new Mfrm.FacetRecord("s3", "t2", "r1", 1));
        records.add(new Mfrm.FacetRecord("s3", "t3", "r2", 1));
        records.add(new Mfrm.FacetRecord("s4", "t1", "r1", 1));
        records.add(new Mfrm.FacetRecord("s4", "t2", "r2", 1));
        records.add(new Mfrm.FacetRecord("s4", "t3", "r3", 0));
        return records;
    }

    @Test
    void calibrationMatchesThePythonReferenceWithinRounding() {
        Mfrm.MfrmResult result = Mfrm.calibrate(records());
        assertEquals(25, result.iterations());
        assertEquals(-7.046997, result.logLikelihood(), 1e-3);
        assertEquals(0.614238, result.severities().get("r3"), 1e-3);
        assertEquals(-0.307119, result.severities().get("r1"), 1e-3);
        assertTrue(result.severities().get("r3") > result.severities().get("r1"));
        assertTrue(result.abilities().get("s1") >= result.abilities().get("s2"));
        assertEquals(0.6138, result.raterFit().get("r1")[0], 1e-3);
        assertEquals(1.1609, result.raterFit().get("r2")[1], 1e-3);
    }

    @Test
    void emptyInputIsSafe() {
        Mfrm.MfrmResult result = Mfrm.calibrate(List.of());
        assertTrue(result.converged());
        assertTrue(result.severities().isEmpty());
    }
}
