package com.papertrail.lockdown;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;

/**
 * AES-256-GCM sealed envelopes.
 *
 * Envelope: {@code "PTA1" || salt(16) || iv(12) || ciphertext+tag(16)}
 * The key is derived from a passphrase with PBKDF2-HMAC-SHA256 and a fresh salt.
 */
public final class AesVault {
    public static final String ALGORITHM = "AES-256-GCM";
    public static final int SALT_BYTES = 16;
    public static final int IV_BYTES = 12;
    public static final int TAG_BITS = 128;
    public static final int KEY_BITS = 256;
    public static final int DEFAULT_ITERATIONS = 210_000;

    private static final byte[] MAGIC = new byte[] {'P', 'T', 'A', '1'};
    private static final SecureRandom RANDOM = new SecureRandom();

    private AesVault() {}

    public static SecretKey deriveKey(char[] passphrase, byte[] salt, int iterations) throws GeneralSecurityException {
        if (passphrase == null || passphrase.length == 0) {
            throw new GeneralSecurityException("A vault passphrase is required.");
        }
        PBEKeySpec spec = new PBEKeySpec(passphrase, salt, iterations, KEY_BITS);
        try {
            SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            return new SecretKeySpec(factory.generateSecret(spec).getEncoded(), "AES");
        } finally {
            spec.clearPassword();
        }
    }

    public static byte[] seal(byte[] plaintext, char[] passphrase, byte[] aad) throws GeneralSecurityException {
        return seal(plaintext, passphrase, aad, DEFAULT_ITERATIONS);
    }

    public static byte[] seal(byte[] plaintext, char[] passphrase, byte[] aad, int iterations)
            throws GeneralSecurityException {
        byte[] salt = new byte[SALT_BYTES];
        byte[] iv = new byte[IV_BYTES];
        RANDOM.nextBytes(salt);
        RANDOM.nextBytes(iv);
        SecretKey key = deriveKey(passphrase, salt, iterations);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        if (aad != null && aad.length > 0) {
            cipher.updateAAD(aad);
        }
        byte[] ciphertext = cipher.doFinal(plaintext);

        return ByteBuffer.allocate(MAGIC.length + SALT_BYTES + IV_BYTES + ciphertext.length)
                .put(MAGIC)
                .put(salt)
                .put(iv)
                .put(ciphertext)
                .array();
    }

    public static byte[] open(byte[] envelope, char[] passphrase, byte[] aad) throws GeneralSecurityException {
        return open(envelope, passphrase, aad, DEFAULT_ITERATIONS);
    }

    public static byte[] open(byte[] envelope, char[] passphrase, byte[] aad, int iterations)
            throws GeneralSecurityException {
        int header = MAGIC.length + SALT_BYTES + IV_BYTES;
        if (envelope == null || envelope.length <= header + TAG_BITS / 8) {
            throw new GeneralSecurityException("Encrypted vault data is malformed.");
        }
        for (int i = 0; i < MAGIC.length; i++) {
            if (envelope[i] != MAGIC[i]) {
                throw new GeneralSecurityException("Encrypted vault data has an unknown format.");
            }
        }
        ByteBuffer buffer = ByteBuffer.wrap(envelope, MAGIC.length, envelope.length - MAGIC.length);
        byte[] salt = new byte[SALT_BYTES];
        byte[] iv = new byte[IV_BYTES];
        buffer.get(salt);
        buffer.get(iv);
        byte[] ciphertext = new byte[buffer.remaining()];
        buffer.get(ciphertext);

        SecretKey key = deriveKey(passphrase, salt, iterations);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
        if (aad != null && aad.length > 0) {
            cipher.updateAAD(aad);
        }
        try {
            return cipher.doFinal(ciphertext);
        } catch (AEADBadTagException error) {
            throw new GeneralSecurityException("Encrypted vault data failed authentication (wrong key or tampered).", error);
        }
    }

    public static byte[] aad(String context) {
        return ("papertrail.lockdown.vault.v1|" + (context == null ? "" : context)).getBytes(StandardCharsets.UTF_8);
    }
}
