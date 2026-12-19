package com.papertrail.lockdown;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ExamVaultTest {
    private static final char[] PASSPHRASE = "vault-passphrase".toCharArray();

    @TempDir
    Path tempDir;

    @Test
    void persistsValuesEncryptedAndReloadsThem() throws Exception {
        Path file = tempDir.resolve("session.vault");
        try (ExamVault vault = ExamVault.open(file, PASSPHRASE)) {
            vault.put("exam.title", "Biology Paper 2");
            vault.put("answers", List.of("mitochondria is the powerhouse"));
            vault.put("attempt.returnedMinutes", 15);
            vault.save();
        }

        byte[] onDisk = Files.readAllBytes(file);
        String asText = new String(onDisk, StandardCharsets.ISO_8859_1);
        assertFalse(asText.contains("Biology Paper 2"));
        assertFalse(asText.contains("mitochondria"));
        assertTrue(Files.notExists(tempDir.resolve("session.vault.tmp")));

        try (ExamVault reopened = ExamVault.open(file, PASSPHRASE)) {
            assertEquals("Biology Paper 2", reopened.getString("exam.title", ""));
            assertEquals("15", reopened.getString("attempt.returnedMinutes", ""));
            assertTrue(reopened.get("answers") instanceof List);
        }
    }

    @Test
    void aWrongPassphraseCannotOpenTheVault() throws Exception {
        Path file = tempDir.resolve("session.vault");
        try (ExamVault vault = ExamVault.open(file, PASSPHRASE)) {
            vault.put("k", "v");
            vault.save();
        }
        assertThrows(GeneralSecurityException.class, () -> ExamVault.open(file, "wrong".toCharArray()));
    }

    @Test
    void missingFilesOpenAsAnEmptyVault() throws Exception {
        Path file = tempDir.resolve("nested").resolve("fresh.vault");
        try (ExamVault vault = ExamVault.open(file, PASSPHRASE)) {
            assertEquals(null, vault.get("nothing"));
            vault.put("seed", true);
            vault.save();
        }
        assertTrue(Files.exists(file));
    }
}
