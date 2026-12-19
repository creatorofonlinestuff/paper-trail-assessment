package com.papertrail.lockdown;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class KioskHttpServerTest {
    @TempDir
    Path tempDir;

    private ExamVault vault;
    private KioskHttpServer server;
    private HttpClient client;

    @BeforeEach
    void setUp() throws Exception {
        Path web = tempDir.resolve("web");
        Files.createDirectories(web);
        Files.writeString(web.resolve("index.html"), "<!doctype html><html><body><h1>PaperTrail shell</h1></body></html>");
        Files.writeString(tempDir.resolve("outside-secret.txt"), "OUTSIDE-SECRET");

        vault = ExamVault.open(tempDir.resolve("session.vault"), "vault-pass".toCharArray());
        vault.put("exam.title", "Test Paper");
        vault.put("exam.subject", "Biology");
        vault.put("exam.durationMinutes", 30);
        vault.put("exam.questions", List.of());
        vault.put("attempt.status", "in_progress");
        vault.put("attempt.endsAt", Instant.now().plusSeconds(600).toString());
        vault.save();

        server = KioskHttpServer.start(web, vault, LockdownPolicy.defaults(), "handshake-secret", "teacher-key");
        client = HttpClient.newHttpClient();
    }

    @AfterEach
    void tearDown() {
        if (server != null) server.close();
        if (vault != null) vault.close();
    }

    @Test
    void servesTheExamShellWithSecureHeaders() throws Exception {
        HttpResponse<String> res = get("/");
        assertEquals(200, res.statusCode());
        assertTrue(res.body().contains("PaperTrail shell"));
        assertTrue(res.headers().firstValue("Content-Security-Policy").orElse("").contains("default-src 'self'"));
        assertTrue(res.headers().firstValue("Content-Type").orElse("").startsWith("text/html"));
    }

    @Test
    void blocksPathTraversal() throws Exception {
        HttpResponse<String> res = get("/%2e%2e/outside-secret.txt");
        assertEquals(404, res.statusCode());
        assertFalse(res.body().contains("OUTSIDE-SECRET"));
    }

    @Test
    void exposesTheSessionAndASignedHandshake() throws Exception {
        JsonObject session = json(get("/api/session"));
        assertEquals("Test Paper", session.getAsJsonObject("exam").get("title").getAsString());
        assertEquals("in_progress", session.getAsJsonObject("attempt").get("status").getAsString());
        assertTrue(session.get("handshakeToken").getAsString().startsWith("ptd1."));
        assertFalse(session.get("sessionNonce").getAsString().isBlank());
        assertEquals("custom", session.get("mode").getAsString());
    }

    @Test
    void answersRequireTheSessionHeaderAndAreEncryptedOnDisk() throws Exception {
        JsonObject session = json(get("/api/session"));
        String nonce = session.get("sessionNonce").getAsString();

        HttpResponse<String> denied = post("/api/answers", "{\"questionId\":\"q1\",\"answer\":\"secret\"}", Map.of());
        assertEquals(403, denied.statusCode());

        HttpResponse<String> saved = post("/api/answers",
                "{\"questionId\":\"q1\",\"answer\":\"PLAINTEXT-ANSWER\"}",
                Map.of("X-PT-Session", nonce));
        assertEquals(200, saved.statusCode());
        assertEquals("AES-256-GCM", json(saved).get("encryption").getAsString());

        byte[] onDisk = Files.readAllBytes(tempDir.resolve("session.vault"));
        assertFalse(new String(onDisk, StandardCharsets.ISO_8859_1).contains("PLAINTEXT-ANSWER"));
        assertTrue(String.valueOf(vault.get("answers")).contains("PLAINTEXT-ANSWER"));
    }

    @Test
    void teacherCanReturnASubmittedPaperWithACustomTimer() throws Exception {
        JsonObject session = json(get("/api/session"));
        String nonce = session.get("sessionNonce").getAsString();

        assertEquals(200, post("/api/submit", "{}", Map.of("X-PT-Session", nonce)).statusCode());
        assertEquals("submitted",
                json(get("/api/session")).getAsJsonObject("attempt").get("status").getAsString());

        HttpResponse<String> denied = post("/api/teacher/return", "{\"minutes\":20}", Map.of());
        assertEquals(403, denied.statusCode());

        HttpResponse<String> returned = post("/api/teacher/return",
                "{\"minutes\":20,\"note\":\"Fix Q2 units\"}",
                Map.of("X-PT-Teacher-Key", "teacher-key"));
        assertEquals(200, returned.statusCode());
        JsonObject attempt = json(returned).getAsJsonObject("attempt");
        assertEquals("in_progress", attempt.get("status").getAsString());
        assertEquals(20, attempt.get("returnedMinutes").getAsInt());
        assertEquals("Fix Q2 units", attempt.get("returnNote").getAsString());
        long endsAtMs = Instant.parse(attempt.get("endsAt").getAsString()).toEpochMilli();
        assertTrue(endsAtMs > System.currentTimeMillis() + 18 * 60_000);

        JsonObject refreshed = json(get("/api/session")).getAsJsonObject("attempt");
        assertEquals("in_progress", refreshed.get("status").getAsString());
        assertEquals(1, refreshed.get("returnedCount").getAsInt());
    }

    @Test
    void handshakeVerificationAcceptsTheIssuedToken() throws Exception {
        String token = json(get("/api/session")).get("handshakeToken").getAsString();
        HttpResponse<String> res = post("/api/handshake/verify",
                "{\"token\":\"" + token + "\"}", Map.of());
        assertEquals(200, res.statusCode());
        assertTrue(json(res).get("ok").getAsBoolean());
        assertEquals(401, post("/api/handshake/verify", "{\"token\":\"ptd1.bad.token\"}", Map.of()).statusCode());
    }

    @Test
    void crossOriginStudentCallsAreRejected() throws Exception {
        JsonObject session = json(get("/api/session"));
        String nonce = session.get("sessionNonce").getAsString();
        HttpResponse<String> res = post("/api/answers",
                "{\"questionId\":\"q1\",\"answer\":\"x\"}",
                Map.of("X-PT-Session", nonce, "Origin", "https://evil.example"));
        assertEquals(403, res.statusCode());
    }

    @Test
    void focusEventsAreRecordedAndCanLockTheAttempt() throws Exception {
        String nonce = json(get("/api/session")).get("sessionNonce").getAsString();
        JsonObject last = null;
        for (int i = 0; i < 3; i++) {
            HttpResponse<String> res = post("/api/events",
                    "{\"type\":\"focus_lost\",\"durationSeconds\":4}",
                    Map.of("X-PT-Session", nonce));
            assertEquals(200, res.statusCode());
            last = json(res);
        }
        assertNotNull(last);
        assertEquals(3, last.get("focusLosses").getAsInt());
        assertTrue(last.get("locked").getAsBoolean());
    }

    private HttpResponse<String> get(String path) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create(server.baseUrl() + path.substring(1))).GET().build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> post(String path, String body, Map<String, String> headers) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(server.baseUrl() + path.substring(1)))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        headers.forEach(builder::header);
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static JsonObject json(HttpResponse<String> response) {
        return JsonParser.parseString(response.body()).getAsJsonObject();
    }
}
