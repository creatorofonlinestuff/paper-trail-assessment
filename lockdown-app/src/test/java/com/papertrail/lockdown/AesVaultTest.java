package com.papertrail.lockdown;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AesVaultTest {
    private static final char[] PASSPHRASE = "correct horse battery staple".toCharArray();
    private static final int FAST_ITERATIONS = 1_000;

    @Test
    void sealsAndOpensWithAes256Gcm() throws Exception {
        byte[] plaintext = "{\"answer\":\"secret value\"}".getBytes(StandardCharsets.UTF_8);
        byte[] aad = AesVault.aad("session.vault");
        byte[] sealed = AesVault.seal(plaintext, PASSPHRASE, aad, FAST_ITERATIONS);
        assertTrue(sealed.length > plaintext.length);
        assertFalse(new String(sealed, StandardCharsets.ISO_8859_1).contains("secret value"));
        assertArrayEquals(plaintext, AesVault.open(sealed, PASSPHRASE, aad, FAST_ITERATIONS));
    }

    @Test
    void usesAFreshSaltAndIvPerSeal() throws Exception {
        byte[] plaintext = "same input".getBytes(StandardCharsets.UTF_8);
        byte[] first = AesVault.seal(plaintext, PASSPHRASE, null, FAST_ITERATIONS);
        byte[] second = AesVault.seal(plaintext, PASSPHRASE, null, FAST_ITERATIONS);
        assertFalse(Arrays.equals(first, second));
    }

    @Test
    void rejectsTheWrongPassphraseAndTamperedCiphertext() throws Exception {
        byte[] sealed = AesVault.seal("locked".getBytes(StandardCharsets.UTF_8), PASSPHRASE, null, FAST_ITERATIONS);
        assertThrows(GeneralSecurityException.class,
                () -> AesVault.open(sealed, "wrong passphrase".toCharArray(), null, FAST_ITERATIONS));

        byte[] tampered = sealed.clone();
        tampered[tampered.length - 1] ^= 0x01;
        assertThrows(GeneralSecurityException.class,
                () -> AesVault.open(tampered, PASSPHRASE, null, FAST_ITERATIONS));
    }

    @Test
    void bindsTheEnvelopeToItsAadContext() throws Exception {
        byte[] sealed = AesVault.seal("ctx".getBytes(StandardCharsets.UTF_8), PASSPHRASE, AesVault.aad("a"), FAST_ITERATIONS);
        assertThrows(GeneralSecurityException.class,
                () -> AesVault.open(sealed, PASSPHRASE, AesVault.aad("b"), FAST_ITERATIONS));
    }

    @Test
    void rejectsMalformedEnvelopes() {
        assertThrows(GeneralSecurityException.class,
                () -> AesVault.open("bad".getBytes(StandardCharsets.UTF_8), PASSPHRASE, null, FAST_ITERATIONS));
        assertThrows(GeneralSecurityException.class, () -> AesVault.deriveKey(new char[0], new byte[16], FAST_ITERATIONS));
    }
}
