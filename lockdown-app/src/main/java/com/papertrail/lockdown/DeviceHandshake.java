package com.papertrail.lockdown;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Signed device handshake token shared with the Papertrail web app.
 *
 * Format: {@code ptd1.<base64url(payload json)>.<base64url(hmac-sha256)>}
 * Payload: {@code {"app": "...", "deviceId": "...", "iat": <epoch seconds>}}
 */
public final class DeviceHandshake {
    public static final String TOKEN_PREFIX = "ptd1";
    public static final long DEFAULT_MAX_AGE_SECONDS = 120;
    private static final Gson GSON = new Gson();
    private static final String HMAC_ALGORITHM = "HmacSHA256";

    private DeviceHandshake() {}

    public record Payload(String app, String deviceId, long iat) {}

    public static final class HandshakeException extends Exception {
        public HandshakeException(String message) {
            super(message);
        }
    }

    public static String createToken(String app, String deviceId, long iatEpochSeconds, String secret) {
        if (secret == null || secret.isEmpty()) {
            throw new IllegalArgumentException("A handshake secret is required.");
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("app", app);
        payload.put("deviceId", deviceId);
        payload.put("iat", iatEpochSeconds);
        String payloadText = base64Url(GSON.toJson(payload).getBytes(StandardCharsets.UTF_8));
        String signingInput = TOKEN_PREFIX + "." + payloadText;
        return signingInput + "." + base64Url(hmacSha256(secret, signingInput));
    }

    public static Payload verifyToken(String token, String secret, long nowEpochSeconds, long maxAgeSeconds)
            throws HandshakeException {
        String[] parts = token == null ? new String[0] : token.trim().split("\\.");
        if (parts.length != 3 || !TOKEN_PREFIX.equals(parts[0])) {
            throw new HandshakeException("Malformed device handshake token.");
        }
        if (secret == null || secret.isEmpty()) {
            throw new HandshakeException("Custom lockdown secret is not configured.");
        }
        byte[] expected = hmacSha256(secret, TOKEN_PREFIX + "." + parts[1]);
        byte[] actual;
        try {
            actual = Base64.getUrlDecoder().decode(parts[2]);
        } catch (IllegalArgumentException error) {
            throw new HandshakeException("Device handshake signature is not valid base64url.");
        }
        if (!MessageDigest.isEqual(expected, actual)) {
            throw new HandshakeException("Device handshake signature is invalid.");
        }

        Payload payload;
        try {
            JsonObject json = JsonParser.parseString(
                    new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8)).getAsJsonObject();
            if (!json.has("app") || !json.has("iat")) {
                throw new HandshakeException("Device handshake payload is incomplete.");
            }
            payload = new Payload(
                    json.get("app").getAsString(),
                    json.has("deviceId") ? json.get("deviceId").getAsString() : "",
                    json.get("iat").getAsLong());
        } catch (HandshakeException error) {
            throw error;
        } catch (RuntimeException error) {
            throw new HandshakeException("Device handshake payload is not valid JSON.");
        }

        long maxAge = Math.max(5, maxAgeSeconds) * 1000L;
        if (payload.iat() * 1000L + maxAge < nowEpochSeconds * 1000L) {
            throw new HandshakeException("Device handshake token has expired.");
        }
        if (payload.iat() * 1000L - nowEpochSeconds * 1000L > 60_000L) {
            throw new HandshakeException("Device handshake token is from the future.");
        }
        return payload;
    }

    private static byte[] hmacSha256(String secret, String input) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_ALGORITHM));
            return mac.doFinal(input.getBytes(StandardCharsets.UTF_8));
        } catch (Exception error) {
            throw new IllegalStateException("HMAC-SHA256 is unavailable.", error);
        }
    }

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
