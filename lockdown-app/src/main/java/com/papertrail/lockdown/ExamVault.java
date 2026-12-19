package com.papertrail.lockdown;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.reflect.TypeToken;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * AES-256-GCM encrypted key/value store for a lockdown session.
 *
 * Everything (exam payload, answers, return metadata, proctor events) is sealed
 * on disk. The file is only ever written atomically and never contains plaintext.
 */
public final class ExamVault implements AutoCloseable {
    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();
    private static final TypeToken<LinkedHashMap<String, Object>> MAP_TYPE =
            new TypeToken<LinkedHashMap<String, Object>>() {};
    private static final int SAVE_ITERATIONS = AesVault.DEFAULT_ITERATIONS;

    private final Path file;
    private final char[] passphrase;
    private Map<String, Object> data = new LinkedHashMap<>();

    private ExamVault(Path file, char[] passphrase) {
        this.file = file;
        this.passphrase = passphrase.clone();
    }

    public static ExamVault open(Path file, char[] passphrase) throws IOException, GeneralSecurityException {
        ExamVault vault = new ExamVault(file, passphrase);
        if (Files.exists(file)) {
            byte[] sealed = Files.readAllBytes(file);
            byte[] plain = AesVault.open(sealed, passphrase, AesVault.aad(file.getFileName().toString()));
            Map<String, Object> loaded = GSON.fromJson(new String(plain, StandardCharsets.UTF_8), MAP_TYPE.getType());
            if (loaded != null) {
                vault.data = new LinkedHashMap<>(loaded);
            }
        }
        return vault;
    }

    public Path file() {
        return file;
    }

    public synchronized void put(String key, Object value) {
        data.put(key, value);
    }

    public synchronized Object get(String key) {
        return data.get(key);
    }

    public synchronized String getString(String key, String fallback) {
        Object value = data.get(key);
        return value == null ? fallback : stringify(value);
    }

    private static String stringify(Object value) {
        if (value instanceof Number number) {
            double asDouble = number.doubleValue();
            if (!Double.isInfinite(asDouble) && asDouble == Math.rint(asDouble)) {
                return String.valueOf((long) asDouble);
            }
            return String.valueOf(asDouble);
        }
        return String.valueOf(value);
    }

    public synchronized Map<String, Object> snapshot() {
        return new LinkedHashMap<>(data);
    }

    public synchronized void save() throws IOException, GeneralSecurityException {
        byte[] plain = GSON.toJson(data).getBytes(StandardCharsets.UTF_8);
        byte[] sealed = AesVault.seal(plain, passphrase, AesVault.aad(file.getFileName().toString()), SAVE_ITERATIONS);
        Path parent = file.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Path temp = file.resolveSibling(file.getFileName() + ".tmp");
        Files.write(temp, sealed);
        try {
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException error) {
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    @Override
    public void close() {
        java.util.Arrays.fill(passphrase, '\0');
        data.clear();
    }
}
