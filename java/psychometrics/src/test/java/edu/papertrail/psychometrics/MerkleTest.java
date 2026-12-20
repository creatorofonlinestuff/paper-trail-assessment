package edu.papertrail.psychometrics;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class MerkleTest {
    private static final List<String> LEAVES = List.of("rev1", "rev2", "rev3");

    @Test
    void rootMatchesTheTypeScriptEngine() {
        assertEquals("7996e2f44af07d21c4042b3ed0fbdc8cc067498b934fdd89153c4b3e75c4db7b", Merkle.root(LEAVES));
        assertEquals("0940fd37da416176bb1cd03f85f4caf45a9123bf9b5aca6591d8a79ef7a71267",
                Merkle.root(List.of("rev1", "rev2", "rev3-edited")));
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", Merkle.root(List.of()));
    }

    @Test
    void rootIsOrderSensitiveAndDeterministic() {
        assertEquals(Merkle.root(LEAVES), Merkle.root(LEAVES));
        assertNotEquals(Merkle.root(LEAVES), Merkle.root(List.of("rev2", "rev1", "rev3")));
    }

    @Test
    void everyInclusionProofVerifiesAndTamperingFails() {
        String root = Merkle.root(LEAVES);
        for (int index = 0; index < LEAVES.size(); index++) {
            List<String> siblings = Merkle.proof(LEAVES, index);
            assertTrue(Merkle.verify(LEAVES.get(index), index, siblings, root), "index " + index);
            assertFalse(Merkle.verify(LEAVES.get(index) + "-edited", index, siblings, root));
            assertFalse(Merkle.verify(LEAVES.get(index), index, siblings, Merkle.root(List.of("other"))));
        }
    }

    @Test
    void oddLevelsDuplicateTheLastNode() {
        List<String> leaves = List.of("a", "b", "c", "d", "e");
        String root = Merkle.root(leaves);
        List<String> siblings = Merkle.proof(leaves, 4);
        assertTrue(Merkle.verify("e", 4, siblings, root));
        assertFalse(Merkle.verify("d", 4, siblings, root));
    }
}
