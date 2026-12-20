package edu.papertrail.psychometrics;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;

/**
 * Merkle revision chain and inclusion proofs, byte-identical to the
 * TypeScript engine: leaves hash as {@code leaf:<value>}, pairs as
 * {@code node:<left>:<right>}, an odd node is paired with itself and the
 * empty tree is SHA-256("").
 */
public final class Merkle {
    private Merkle() {}

    public static String sha256Hex(String text) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder(hash.length * 2);
            for (byte value : hash) {
                builder.append(String.format("%02x", value));
            }
            return builder.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is required by the Java platform", error);
        }
    }

    public static String root(List<String> leaves) {
        if (leaves.isEmpty()) {
            return sha256Hex("");
        }
        List<String> level = new ArrayList<>();
        for (String leaf : leaves) {
            level.add(sha256Hex("leaf:" + leaf));
        }
        while (level.size() > 1) {
            List<String> next = new ArrayList<>();
            for (int index = 0; index < level.size(); index += 2) {
                String left = level.get(index);
                String right = index + 1 < level.size() ? level.get(index + 1) : left;
                next.add(sha256Hex("node:" + left + ":" + right));
            }
            level = next;
        }
        return level.get(0);
    }

    /** Sibling hashes from the leaf level up, duplicating the last odd node. */
    public static List<String> proof(List<String> leaves, int leafIndex) {
        if (leafIndex < 0 || leafIndex >= leaves.size()) {
            throw new IndexOutOfBoundsException("leaf index " + leafIndex + " outside " + leaves.size() + " leaves");
        }
        List<String> level = new ArrayList<>();
        for (String leaf : leaves) {
            level.add(sha256Hex("leaf:" + leaf));
        }
        List<String> siblings = new ArrayList<>();
        int index = leafIndex;
        while (level.size() > 1) {
            int sibling = index % 2 == 0 ? index + 1 : index - 1;
            siblings.add(sibling < level.size() ? level.get(sibling) : level.get(index));
            List<String> next = new ArrayList<>();
            for (int position = 0; position < level.size(); position += 2) {
                String left = level.get(position);
                String right = position + 1 < level.size() ? level.get(position + 1) : left;
                next.add(sha256Hex("node:" + left + ":" + right));
            }
            level = next;
            index /= 2;
        }
        return siblings;
    }

    public static boolean verify(String leaf, int leafIndex, List<String> siblings, String expectedRoot) {
        String current = sha256Hex("leaf:" + leaf);
        int index = leafIndex;
        for (String sibling : siblings) {
            current = index % 2 == 0
                    ? sha256Hex("node:" + current + ":" + sibling)
                    : sha256Hex("node:" + sibling + ":" + current);
            index /= 2;
        }
        return current.equals(expectedRoot);
    }
}
