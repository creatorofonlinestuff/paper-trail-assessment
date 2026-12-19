package com.papertrail.lockdown;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * Loopback-only HTTP server that serves the PaperTrail Lockdown exam shell and
 * the encrypted session API. Binds to 127.0.0.1 on an ephemeral port.
 */
public final class KioskHttpServer implements AutoCloseable {
    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();
    private static final int MAX_BODY_BYTES = 1_048_576;
    private static final String SESSION_HEADER = "X-PT-Session";
    private static final String TEACHER_HEADER = "X-PT-Teacher-Key";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final HttpServer server;
    private final Path webRoot;
    private final ExamVault vault;
    private final LockdownPolicy policy;
    private final String handshakeSecret;
    private final String teacherKey;
    private final String sessionNonce;
    private final String appId;
    private final String deviceId;
    private final LockdownGuard guard;

    private KioskHttpServer(Path webRoot, ExamVault vault, LockdownPolicy policy, String handshakeSecret,
                            String teacherKey, String appId, String deviceId) throws IOException {
        this.webRoot = webRoot.toAbsolutePath().normalize();
        this.vault = vault;
        this.policy = policy == null ? LockdownPolicy.defaults() : policy;
        this.handshakeSecret = handshakeSecret;
        this.teacherKey = teacherKey;
        this.appId = appId;
        this.deviceId = deviceId;
        this.guard = new LockdownGuard(this.policy);
        this.sessionNonce = randomBase64Url(24);
        this.server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        this.server.setExecutor(Executors.newFixedThreadPool(4));
        this.server.createContext("/api/session", this::handleSession);
        this.server.createContext("/api/answers", this::handleAnswers);
        this.server.createContext("/api/events", this::handleEvents);
        this.server.createContext("/api/submit", this::handleSubmit);
        this.server.createContext("/api/teacher/return", this::handleTeacherReturn);
        this.server.createContext("/api/handshake/verify", this::handleHandshakeVerify);
        this.server.createContext("/", this::handleStatic);
        this.server.start();
    }

    public static KioskHttpServer start(Path webRoot, ExamVault vault, LockdownPolicy policy,
                                        String handshakeSecret, String teacherKey) throws IOException {
        return new KioskHttpServer(webRoot, vault, policy, handshakeSecret, teacherKey,
                "papertrail-lockdown", "device-" + randomBase64Url(9));
    }

    public int port() {
        return server.getAddress().getPort();
    }

    public String baseUrl() {
        return "http://127.0.0.1:" + port() + "/";
    }

    public String sessionNonce() {
        return sessionNonce;
    }

    public String teacherKey() {
        return teacherKey;
    }

    /* ---------------- API ---------------- */

    private void handleSession(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "GET")) return;
        try {
            JsonObject session = buildSession();
            sendJson(exchange, 200, session);
        } catch (RuntimeException error) {
            sendJson(exchange, 500, error("Could not build the lockdown session."));
        }
    }

    private JsonObject buildSession() {
        JsonObject session = new JsonObject();
        session.addProperty("app", "Papertrail Lockdown");
        session.addProperty("version", "1.0.0");
        session.addProperty("mode", "custom");
        session.addProperty("appId", appId);
        session.addProperty("deviceId", deviceId);
        session.addProperty("serverNow", Instant.now().toString());
        session.addProperty("sessionNonce", sessionNonce);

        JsonObject exam = new JsonObject();
        exam.addProperty("title", vault.getString("exam.title", "Papertrail Assessment"));
        exam.addProperty("subject", vault.getString("exam.subject", "General"));
        exam.addProperty("durationMinutes", number(vault.get("exam.durationMinutes"), 60));
        JsonElement questions = vault.get("exam.questions") == null
                ? new JsonArray()
                : GSON.toJsonTree(vault.get("exam.questions"));
        exam.add("questions", questions);
        session.add("exam", exam);

        JsonObject attempt = new JsonObject();
        attempt.addProperty("status", vault.getString("attempt.status", "in_progress"));
        attempt.addProperty("endsAt", vault.getString("attempt.endsAt", Instant.now().toString()));
        attempt.addProperty("submittedAt", vault.getString("attempt.submittedAt", ""));
        attempt.addProperty("returnedAt", vault.getString("attempt.returnedAt", ""));
        attempt.addProperty("returnedMinutes", number(vault.get("attempt.returnedMinutes"), 0));
        attempt.addProperty("returnNote", vault.getString("attempt.returnNote", ""));
        attempt.addProperty("returnedCount", number(vault.get("attempt.returnedCount"), 0));
        session.add("attempt", attempt);

        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(
                true,
                number(vault.get("proctor.focusLosses"), 0),
                number(vault.get("proctor.focusLossPardoned"), 0),
                Boolean.parseBoolean(vault.getString("proctor.locked", "false"))));
        JsonObject lockdown = new JsonObject();
        lockdown.addProperty("allowed", decision.allowed());
        lockdown.addProperty("locked", decision.locked());
        lockdown.addProperty("requiresFullscreen", decision.requiresFullscreen());
        lockdown.addProperty("activeStrikes", decision.activeStrikes());
        lockdown.addProperty("badge", decision.badge());
        lockdown.addProperty("reason", decision.reason());
        lockdown.addProperty("maxFocusWarnings", policy.maxFocusWarnings());
        session.add("lockdown", lockdown);

        long now = Instant.now().getEpochSecond();
        session.addProperty("handshakeToken", DeviceHandshake.createToken(appId, deviceId, now, handshakeSecret));
        return session;
    }

    private void handleAnswers(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "POST")) return;
        if (!requireSession(exchange)) return;
        JsonObject body = readJsonBody(exchange);
        if (body == null) return;
        String questionId = body.has("questionId") ? body.get("questionId").getAsString() : "";
        if (questionId.isBlank()) {
            sendJson(exchange, 400, error("A questionId is required."));
            return;
        }
        JsonElement answer = body.has("answer") ? body.get("answer") : JsonNull.INSTANCE;
        JsonObject answers = storedAnswers();
        answers.add(questionId, answer);
        synchronized (vault) {
            vault.put("answers", answers);
            vault.put("answers.updatedAt", Instant.now().toString());
            try {
                vault.save();
            } catch (GeneralSecurityException error) {
                sendJson(exchange, 500, error("Could not encrypt the answer vault."));
                return;
            }
        }
        JsonObject result = new JsonObject();
        result.addProperty("saved", true);
        result.addProperty("questionId", questionId);
        result.addProperty("encryption", AesVault.ALGORITHM);
        sendJson(exchange, 200, result);
    }

    private void handleEvents(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "POST")) return;
        if (!requireSession(exchange)) return;
        JsonObject body = readJsonBody(exchange);
        if (body == null) return;
        String type = body.has("type") ? body.get("type").getAsString() : "focus_lost";
        int duration = body.has("durationSeconds") ? Math.max(0, body.get("durationSeconds").getAsInt()) : 0;
        int losses = number(vault.get("proctor.focusLosses"), 0) + ("focus_lost".equals(type) ? 1 : 0);
        synchronized (vault) {
            vault.put("proctor.focusLosses", losses);
            vault.put("proctor.lastEvent", type + ":" + duration + "s@" + Instant.now());
            try {
                vault.save();
            } catch (GeneralSecurityException error) {
                sendJson(exchange, 500, error("Could not encrypt the proctor log."));
                return;
            }
        }
        LockdownGuard.Decision decision = guard.evaluate(new LockdownGuard.Signals(
                true, losses, number(vault.get("proctor.focusLossPardoned"), 0),
                Boolean.parseBoolean(vault.getString("proctor.locked", "false"))));
        JsonObject result = new JsonObject();
        result.addProperty("recorded", true);
        result.addProperty("focusLosses", losses);
        result.addProperty("locked", decision.locked());
        result.addProperty("badge", decision.badge());
        sendJson(exchange, 200, result);
    }

    private void handleSubmit(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "POST")) return;
        if (!requireSession(exchange)) return;
        String submittedAt = Instant.now().toString();
        synchronized (vault) {
            vault.put("attempt.status", "submitted");
            vault.put("attempt.submittedAt", submittedAt);
            try {
                vault.save();
            } catch (GeneralSecurityException error) {
                sendJson(exchange, 500, error("Could not seal the submission."));
                return;
            }
        }
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("submittedAt", submittedAt);
        result.addProperty("encryption", AesVault.ALGORITHM);
        sendJson(exchange, 200, result);
    }

    /** Teacher action: reopen a submitted paper with a custom revision timer. */
    private void handleTeacherReturn(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "POST")) return;
        if (!teacherKey.equals(exchange.getRequestHeaders().getFirst(TEACHER_HEADER))) {
            sendJson(exchange, 403, error("A valid teacher key is required to return this paper."));
            return;
        }
        JsonObject body = readJsonBody(exchange);
        if (body == null) return;
        int minutes = Math.max(1, Math.min(240,
                body.has("minutes") ? Math.round(body.get("minutes").getAsFloat()) : 15));
        String note = body.has("note") ? body.get("note").getAsString() : "";
        if (note.length() > 500) {
            note = note.substring(0, 500);
        }
        String returnedAt = Instant.now().toString();
        String endsAt = Instant.now().plusSeconds(minutes * 60L).toString();
        int returnedCount = number(vault.get("attempt.returnedCount"), 0) + 1;
        synchronized (vault) {
            vault.put("attempt.status", "in_progress");
            vault.put("attempt.submittedAt", "");
            vault.put("attempt.endsAt", endsAt);
            vault.put("attempt.returnedAt", returnedAt);
            vault.put("attempt.returnedMinutes", minutes);
            vault.put("attempt.returnNote", note);
            vault.put("attempt.returnedCount", returnedCount);
            try {
                vault.save();
            } catch (GeneralSecurityException error) {
                sendJson(exchange, 500, error("Could not encrypt the return state."));
                return;
            }
        }
        JsonObject attempt = new JsonObject();
        attempt.addProperty("status", "in_progress");
        attempt.addProperty("endsAt", endsAt);
        attempt.addProperty("returnedAt", returnedAt);
        attempt.addProperty("returnedMinutes", minutes);
        attempt.addProperty("returnNote", note);
        attempt.addProperty("returnedCount", returnedCount);
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.add("attempt", attempt);
        sendJson(exchange, 200, result);
    }

    private void handleHandshakeVerify(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "POST")) return;
        JsonObject body = readJsonBody(exchange);
        if (body == null) return;
        String token = body.has("token") ? body.get("token").getAsString() : "";
        try {
            DeviceHandshake.Payload payload = DeviceHandshake.verifyToken(
                    token, handshakeSecret, Instant.now().getEpochSecond(), policy.tokenMaxAgeSeconds());
            JsonObject result = new JsonObject();
            result.addProperty("ok", true);
            result.addProperty("app", payload.app());
            result.addProperty("deviceId", payload.deviceId());
            result.addProperty("iat", payload.iat());
            sendJson(exchange, 200, result);
        } catch (DeviceHandshake.HandshakeException error) {
            sendJson(exchange, 401, error(error.getMessage()));
        }
    }

    /* ---------------- helpers ---------------- */

    private JsonObject storedAnswers() {
        Object stored = vault.get("answers");
        if (stored == null) {
            return new JsonObject();
        }
        JsonElement element = GSON.toJsonTree(stored);
        return element.isJsonObject() ? element.getAsJsonObject() : new JsonObject();
    }

    private boolean requireMethod(HttpExchange exchange, String method) throws IOException {
        if (method.equalsIgnoreCase(exchange.getRequestMethod())) {
            return true;
        }
        exchange.getResponseHeaders().set("Allow", method);
        sendJson(exchange, 405, error("Use " + method + " for this endpoint."));
        return false;
    }

    private boolean requireSession(HttpExchange exchange) throws IOException {
        if (!sessionNonce.equals(exchange.getRequestHeaders().getFirst(SESSION_HEADER))) {
            sendJson(exchange, 403, error("Missing or invalid lockdown session header."));
            return false;
        }
        String origin = exchange.getRequestHeaders().getFirst("Origin");
        if (origin != null && !origin.equals("http://127.0.0.1:" + port()) && !origin.equals("http://localhost:" + port())) {
            sendJson(exchange, 403, error("Cross-origin requests are not allowed."));
            return false;
        }
        return true;
    }

    private JsonObject readJsonBody(HttpExchange exchange) throws IOException {
        byte[] raw;
        try (InputStream input = exchange.getRequestBody()) {
            raw = input.readNBytes(MAX_BODY_BYTES + 1);
        }
        if (raw.length > MAX_BODY_BYTES) {
            sendJson(exchange, 413, error("Request body is too large."));
            return null;
        }
        try {
            JsonElement parsed = JsonParser.parseString(new String(raw, StandardCharsets.UTF_8));
            if (!parsed.isJsonObject()) {
                sendJson(exchange, 400, error("Expected a JSON object."));
                return null;
            }
            return parsed.getAsJsonObject();
        } catch (RuntimeException error) {
            sendJson(exchange, 400, error("Request body is not valid JSON."));
            return null;
        }
    }

    private void handleStatic(HttpExchange exchange) throws IOException {
        if (!requireMethod(exchange, "GET")) return;
        String requestPath = exchange.getRequestURI().getPath();
        String relative = "/".equals(requestPath) || requestPath.isEmpty() ? "index.html" : requestPath.substring(1);
        Path resolved = webRoot.resolve(relative).normalize();
        if (!resolved.startsWith(webRoot) || !Files.isRegularFile(resolved)) {
            sendText(exchange, 404, "Not found");
            return;
        }
        byte[] content = Files.readAllBytes(resolved);
        String type = contentType(resolved.getFileName().toString());
        exchange.getResponseHeaders().set("Content-Type", type);
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.getResponseHeaders().set("Referrer-Policy", "no-referrer");
        if (type.startsWith("text/html")) {
            exchange.getResponseHeaders().set("Content-Security-Policy",
                    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
                            + "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        }
        exchange.sendResponseHeaders(200, content.length);
        exchange.getResponseBody().write(content);
        exchange.close();
    }

    private static String contentType(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static void sendJson(HttpExchange exchange, int status, JsonObject payload) throws IOException {
        byte[] bytes = GSON.toJson(payload).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private static void sendText(HttpExchange exchange, int status, String text) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private static JsonObject error(String message) {
        JsonObject object = new JsonObject();
        object.addProperty("error", message);
        return object;
    }

    private static int number(Object value, int fallback) {
        if (value == null) return fallback;
        try {
            return (int) Math.round(Double.parseDouble(String.valueOf(value)));
        } catch (NumberFormatException error) {
            return fallback;
        }
    }

    private static String randomBase64Url(int length) {
        byte[] bytes = new byte[length];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public Map<String, String> headersForClient() {
        return Map.of(SESSION_HEADER, sessionNonce);
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
