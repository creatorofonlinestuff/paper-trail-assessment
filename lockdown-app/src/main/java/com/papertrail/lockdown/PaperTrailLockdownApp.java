package com.papertrail.lockdown;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.awt.Desktop;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;

/**
 * PaperTrail Lockdown - Papertrail's own exam kiosk.
 *
 * Starts a loopback exam shell backed by an AES-256-GCM encrypted vault, then
 * launches the installed browser in kiosk/fullscreen mode. The browser is
 * monitored; closing it ends the session.
 *
 * Usage:
 *   java -jar papertrail-lockdown.jar --exam exam.json [--web web] [--no-launch]
 */
public final class PaperTrailLockdownApp {
    private static final SecureRandom RANDOM = new SecureRandom();

    private PaperTrailLockdownApp() {}

    public static void main(String[] args) throws Exception {
        Options options = Options.parse(args);
        String secret = options.secret != null ? options.secret : System.getenv("PT_LOCKDOWN_SECRET");
        if (secret == null || secret.isBlank()) {
            secret = randomSecret();
            System.out.println("[Papertrail Lockdown] Generated session secret (set PT_LOCKDOWN_SECRET to pin it).");
        }
        String teacherKey = options.teacherKey != null ? options.teacherKey : System.getenv("PT_TEACHER_KEY");
        if (teacherKey == null || teacherKey.isBlank()) {
            teacherKey = randomSecret().substring(0, 16);
        }

        Path dataDir = Paths.get(System.getProperty("user.home"), ".papertrail-lockdown");
        Path vaultFile = dataDir.resolve("session.vault");
        ExamVault vault = ExamVault.open(vaultFile, secret.toCharArray());
        try {
            if (options.examFile != null) {
                seedExam(vault, options.examFile);
                vault.save();
            }
            if (vault.get("attempt.endsAt") == null) {
                int minutes = durationMinutes(vault);
                vault.put("attempt.status", "in_progress");
                vault.put("attempt.endsAt", Instant.now().plusSeconds(minutes * 60L).toString());
                vault.put("attempt.returnedCount", 0);
                vault.save();
            }

            Path webRoot = options.webRoot != null
                    ? options.webRoot
                    : Paths.get("lockdown-app", "web");
            if (!Files.isDirectory(webRoot)) {
                webRoot = Paths.get("web");
            }
            if (!Files.isDirectory(webRoot)) {
                throw new IllegalStateException("Could not find the lockdown web assets. Pass --web <path>.");
            }

            KioskHttpServer server = KioskHttpServer.start(
                    webRoot, vault, LockdownPolicy.defaults(), secret, teacherKey);
            Runtime.getRuntime().addShutdownHook(new Thread(() -> {
                server.close();
                vault.close();
            }));

            System.out.println();
            System.out.println("  Papertrail Lockdown is running");
            System.out.println("  Exam shell:  " + server.baseUrl());
            System.out.println("  Vault:       " + vaultFile + " (AES-256-GCM)");
            System.out.println("  Teacher key: " + teacherKey);
            System.out.println("  Return API:  POST /api/teacher/return  {\"minutes\":15,\"note\":\"...\"}");
            System.out.println();

            Process browser = options.noLaunch ? null : launchBrowser(server.baseUrl(), options.browser);
            if (browser != null) {
                System.out.println("[Papertrail Lockdown] Kiosk browser started (pid " + browser.pid() + ").");
                browser.onExit().get();
                System.out.println("[Papertrail Lockdown] Browser closed - ending session.");
            } else {
                if (!options.noLaunch) {
                    System.out.println("[Papertrail Lockdown] No kiosk browser found; open the URL manually.");
                }
                System.out.println("[Papertrail Lockdown] Press Ctrl+C to end the session.");
                Thread.currentThread().join();
            }
        } finally {
            vault.close();
        }
    }

    private static void seedExam(ExamVault vault, Path examFile) throws IOException {
        JsonObject exam = JsonParser.parseString(Files.readString(examFile, StandardCharsets.UTF_8)).getAsJsonObject();
        vault.put("exam.title", exam.has("title") ? exam.get("title").getAsString() : "Papertrail Assessment");
        vault.put("exam.subject", exam.has("subject") ? exam.get("subject").getAsString() : "General");
        vault.put("exam.durationMinutes", exam.has("durationMinutes") ? exam.get("durationMinutes").getAsInt() : 60);
        JsonArray questions = exam.has("questions") && exam.get("questions").isJsonArray()
                ? exam.getAsJsonArray("questions")
                : new JsonArray();
        List<JsonElement> list = new ArrayList<>();
        for (JsonElement question : questions) {
            list.add(question);
        }
        vault.put("exam.questions", list);
    }

    private static int durationMinutes(ExamVault vault) {
        Object value = vault.get("exam.durationMinutes");
        try {
            return value == null ? 60 : Integer.parseInt(String.valueOf(value).replace(".0", ""));
        } catch (NumberFormatException error) {
            return 60;
        }
    }

    private static Process launchBrowser(String url, String preferred) {
        for (List<String> command : browserCommands(url, preferred)) {
            try {
                Process process = new ProcessBuilder(command)
                        .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
                return process;
            } catch (IOException ignored) {
                // try the next candidate
            }
        }
        try {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(URI.create(url));
                System.out.println("[Papertrail Lockdown] Opened the default browser (not kiosk mode).");
            }
        } catch (Exception ignored) {
            // no browser available
        }
        return null;
    }

    private static List<List<String>> browserCommands(String url, String preferred) {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        List<List<String>> commands = new ArrayList<>();
        boolean wantEdge = preferred == null || preferred.equalsIgnoreCase("edge");
        boolean wantChrome = preferred == null || preferred.equalsIgnoreCase("chrome");

        if (os.contains("win")) {
            String programFiles = System.getenv().getOrDefault("ProgramFiles", "C:\\Program Files");
            String programFilesX86 = System.getenv().getOrDefault("ProgramFiles(x86)", "C:\\Program Files (x86)");
            String localAppData = System.getenv().getOrDefault("LocalAppData", "");
            if (wantEdge) {
                for (String base : new String[] {programFilesX86, programFiles}) {
                    commands.add(List.of(base + "\\Microsoft\\Edge\\Application\\msedge.exe",
                            "--kiosk", url, "--edge-kiosk-type=fullscreen", "--no-first-run"));
                }
            }
            if (wantChrome) {
                commands.add(List.of(programFiles + "\\Google\\Chrome\\Application\\chrome.exe",
                        "--kiosk", "--app=" + url, "--no-first-run", "--disable-pinch"));
                if (!localAppData.isBlank()) {
                    commands.add(List.of(localAppData + "\\Google\\Chrome\\Application\\chrome.exe",
                            "--kiosk", "--app=" + url, "--no-first-run", "--disable-pinch"));
                }
            }
        } else if (os.contains("mac")) {
            if (wantChrome) {
                commands.add(List.of("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                        "--kiosk", "--app=" + url));
            }
            if (wantEdge) {
                commands.add(List.of("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                        "--kiosk", "--app=" + url));
            }
        } else {
            if (wantChrome) {
                commands.add(List.of("google-chrome", "--kiosk", "--app=" + url));
                commands.add(List.of("chromium", "--kiosk", "--app=" + url));
            }
            if (wantEdge) {
                commands.add(List.of("microsoft-edge", "--kiosk", "--app=" + url));
            }
        }
        return commands;
    }

    private static String randomSecret() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static final class Options {
        Path examFile;
        Path webRoot;
        String secret;
        String teacherKey;
        String browser;
        boolean noLaunch;

        static Options parse(String[] args) {
            Options options = new Options();
            for (int i = 0; i < args.length; i++) {
                String arg = args[i];
                switch (arg) {
                    case "--exam" -> options.examFile = Paths.get(requireValue(args, ++i, arg));
                    case "--web" -> options.webRoot = Paths.get(requireValue(args, ++i, arg));
                    case "--secret" -> options.secret = requireValue(args, ++i, arg);
                    case "--teacher-key" -> options.teacherKey = requireValue(args, ++i, arg);
                    case "--browser" -> options.browser = requireValue(args, ++i, arg);
                    case "--no-launch" -> options.noLaunch = true;
                    case "--help", "-h" -> {
                        System.out.println("""
                                Papertrail Lockdown
                                  --exam <file>        Exam JSON to load into the encrypted vault
                                  --web <dir>          Directory with index.html/styles.css/app.js
                                  --secret <value>     Handshake/vault secret (or PT_LOCKDOWN_SECRET)
                                  --teacher-key <v>    Key for the return API (or PT_TEACHER_KEY)
                                  --browser edge|chrome
                                  --no-launch          Serve only, do not open a browser
                                """);
                        System.exit(0);
                    }
                    default -> throw new IllegalArgumentException("Unknown argument: " + arg);
                }
            }
            return options;
        }

        private static String requireValue(String[] args, int index, String flag) {
            if (index >= args.length || args[index].startsWith("--")) {
                throw new IllegalArgumentException(flag + " requires a value.");
            }
            return args[index];
        }
    }
}
