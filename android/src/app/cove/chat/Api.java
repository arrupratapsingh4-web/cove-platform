package app.cove.chat;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Talks to the Cove Worker (JSON over HTTPS) and to Supabase Auth for
 * email/password sign-in. Every request carries the Supabase access token.
 */
final class Api {

    /** One NDJSON event stream. The screen owns the handle and stops it. */
    static final class Stream {
        private volatile boolean stopped;
        private HttpURLConnection connection;

        void stop() {
            stopped = true;
            HttpURLConnection current = connection;
            if (current != null) {
                try { current.disconnect(); } catch (Exception ignored) { }
            }
        }
    }

    interface StreamLine {
        void line(JSONObject event);
    }

    interface PathSource {
        String path();
    }

    interface Done {
        void ok(JSONObject body);
        void fail(String message, int status);
    }

    static final class Err extends Exception {
        final int status;
        Err(String message, int status) {
            super(message);
            this.status = status;
        }
    }

    private final Context app;
    final Session session;
    // Independent screen requests must not wait for each other. Token refresh
    // remains serialized by refreshLock, so a fixed pool is safe here.
    private final ExecutorService pool = Executors.newFixedThreadPool(6);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object refreshLock = new Object();

    Runnable onAuthLost;

    Api(Context context, Session session) {
        this.app = context.getApplicationContext();
        this.session = session;
    }

    void background(Runnable r) {
        pool.execute(r);
    }

    void post(Runnable r) {
        main.post(r);
    }

    /* -------------------------------------------------------------- http */

    private String apiToken() {
        return session.isGuest() ? session.guestToken : session.accessToken;
    }

    JSONObject guestJoin(String spaceId, String displayName) throws Exception {
        JSONObject body = new JSONObject()
                .put("spaceId", spaceId)
                .put("displayName", displayName);
        return http("POST", session.baseUrl + "/api/guest/join", body, null, null);
    }

    JSONObject guestHeartbeat() throws Exception {
        if (!session.isGuest()) return new JSONObject();
        return http("POST", session.baseUrl + "/api/guest/heartbeat", new JSONObject(), session.guestToken, null);
    }

    JSONObject guestLogout() throws Exception {
        if (!session.isGuest()) return new JSONObject();
        return http("POST", session.baseUrl + "/api/guest/logout", new JSONObject(), session.guestToken, null);
    }

    private JSONObject http(String method, String url, JSONObject body, String bearer, String apikey)
            throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            // Android's HttpURLConnection refuses PATCH, so send POST and let the
            // Worker restore the real verb from this header.
            String verb = method;
            if ("PATCH".equals(method) || ("DELETE".equals(method) && body != null)) {
                verb = "POST";
                conn.setRequestProperty("x-http-method-override", method);
            }
            conn.setRequestMethod(verb);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(25000);
                            conn.setRequestProperty("accept", "application/json");
                conn.setRequestProperty("x-cove-platform", "android");
                if (session.deviceId != null && session.deviceId.length() > 0) {
                    conn.setRequestProperty("x-cove-device", session.deviceId);
                }
                if (apikey != null && apikey.length() > 0) conn.setRequestProperty("apikey", apikey);
            if (bearer != null && bearer.length() > 0) {
                conn.setRequestProperty("authorization", "Bearer " + bearer);
            }

            byte[] payload = null;
            if (body != null) {
                payload = body.toString().getBytes("UTF-8");
                conn.setDoOutput(true);
                conn.setRequestProperty("content-type", "application/json; charset=utf-8");
                conn.setFixedLengthStreamingMode(payload.length);
                OutputStream out = conn.getOutputStream();
                try {
                    out.write(payload);
                    out.flush();
                } finally {
                    try { out.close(); } catch (IOException ignored) { }
                }
            }

            int status = conn.getResponseCode();
            String text;
            try {
                InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                text = in == null ? "" : readAll(in);
            } catch (IOException error) {
                text = "";
            }

            JSONObject json = null;
            if (text != null && text.trim().length() > 0) {
                try {
                    json = new JSONObject(text);
                } catch (Exception ignored) {
                    json = null;
                }
            }

            if (status >= 400) {
                throw new Err(errorMessage(json, text, status), status);
            }
            return json == null ? new JSONObject() : json;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int read;
        while ((read = in.read(chunk)) != -1) buffer.write(chunk, 0, read);
        try { in.close(); } catch (IOException ignored) { }
        return new String(buffer.toByteArray(), "UTF-8");
    }

    private static String errorMessage(JSONObject json, String raw, int status) {
        if (json != null) {
            String[] keys = {"error", "msg", "message", "error_description", "hint"};
            for (String key : keys) {
                String value = json.optString(key, "");
                if (value != null && value.length() > 0) return friendly(value);
            }
        }
        if (raw != null && raw.trim().length() > 0 && raw.length() < 300) return friendly(raw.trim());
        if (status == 401) return "Sign in first.";
        return "Request failed (" + status + ").";
    }

    private static String friendly(String message) {
        String m = message.toLowerCase();
        if (m.contains("invalid login credentials")) return "That email and password don't match an account.";
        if (m.contains("email not confirmed")) return "Confirm your email first, then log in.";
        if (m.contains("user already registered")) return "That email already has an account. Log in instead.";
        if (m.contains("password should be at least")) return "Your password needs at least 6 characters.";
        if (m.contains("invalid format") || m.contains("invalid email")) return "That email address doesn't look right.";
        if (m.contains("rate limit") || m.contains("too many")) return "Too many attempts. Wait a minute.";
        return message;
    }

    /* ------------------------------------------------------------ cove api */

    JSONObject call(String method, String path, JSONObject body, String space) throws Exception {
        long startedAt = System.nanoTime();
        StringBuilder url = new StringBuilder(session.baseUrl).append(path);
        if (space != null && space.length() > 0) {
            url.append(path.indexOf('?') >= 0 ? '&' : '?').append("space=").append(enc(space));
        }

        if (session.accessToken.length() > 0
                && session.expiresAt > 0
                && session.expiresAt - System.currentTimeMillis() < 60000L) {
            refreshQuietly();
        }

        try {
            JSONObject result = http(method, url.toString(), body, apiToken(), null);
            logTiming(method, path, startedAt, 200);
            return result;
        } catch (Err first) {
            if (first.status == 401 && refreshQuietly()) {
                JSONObject result = http(method, url.toString(), body, apiToken(), null);
                logTiming(method, path, startedAt, 200);
                return result;
            }
            logTiming(method, path, startedAt, first.status);
            if (first.status == 403 && first.getMessage() != null
                    && first.getMessage().toLowerCase().contains("suspended")) {
                if (onAuthLost != null) main.post(onAuthLost);
            }
            if (first.status == 401 && onAuthLost != null) main.post(onAuthLost);
            throw first;
        }
    }

    /** Logcat tag `CovePerf` measures the actual API round trip on a device. */
    private static void logTiming(String method, String path, long startedAt, int status) {
        long ms = (System.nanoTime() - startedAt) / 1_000_000L;
        android.util.Log.d("CovePerf", method + " " + path + " " + status + " " + ms + "ms");
    }

    private void deliver(final Done done, final JSONObject out) {
        if (done == null) return;
        main.post(new Runnable() {
            public void run() { done.ok(out); }
        });
    }

    private void deliverFail(final Done done, final Exception error) {
        if (done == null) return;
        final int status = error instanceof Err ? ((Err) error).status : 0;
        final String message = error.getMessage() == null
                ? "Network error. Check your connection."
                : error.getMessage();
        main.post(new Runnable() {
            public void run() { done.fail(message, status); }
        });
    }

    void exec(final String method, final String path, final JSONObject body, final String space,
              final Done done) {
        pool.execute(new Runnable() {
            public void run() {
                try {
                    deliver(done, call(method, path, body, space));
                } catch (Exception error) {
                    deliverFail(done, error);
                }
            }
        });
    }

    /**
     * Reads a long-lived NDJSON stream, reconnecting after the Worker's 25s
     * chunk closes. This replaces one-second polling for open conversations.
     */
    Stream stream(final String path, final String space, final StreamLine onLine) {
        return stream(new PathSource() {
            public String path() { return path; }
        }, space, onLine);
    }

    Stream stream(final PathSource source, final String space, final StreamLine onLine) {
        final Stream handle = new Stream();
        Thread thread = new Thread(new Runnable() {
            public void run() {
                int failures = 0;
                while (!handle.stopped) {
                    HttpURLConnection conn = null;
                    boolean received = false;
                    boolean terminal = false;
                    try {
                        if (apiToken().length() > 0
                                && session.expiresAt > 0
                                && session.expiresAt - System.currentTimeMillis() < 60000L) {
                            refreshQuietly();
                        }
                        String path = source.path();
                        StringBuilder url = new StringBuilder(session.baseUrl).append(path);
                        if (space != null && space.length() > 0) {
                            url.append(path.indexOf('?') >= 0 ? '&' : '?')
                                    .append("space=").append(enc(space));
                        }
                        if (session.deviceId != null && session.deviceId.length() > 0) {
                            url.append(url.indexOf("?") >= 0 ? '&' : '?')
                                    .append("device=").append(enc(session.deviceId));
                        }
                        conn = (HttpURLConnection) new URL(url.toString()).openConnection();
                        handle.connection = conn;
                        conn.setRequestMethod("GET");
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(35000);
                        conn.setRequestProperty("accept", "application/x-ndjson");
                        conn.setRequestProperty("authorization", "Bearer " + apiToken());
                        conn.setRequestProperty("x-cove-platform", "android");
                        if (session.deviceId != null && session.deviceId.length() > 0) {
                            conn.setRequestProperty("x-cove-device", session.deviceId);
                        }
                        int status = conn.getResponseCode();
                        if (status == 401) {
                            if (!refreshQuietly()) {
                                terminal = true;
                                handle.stopped = true;
                                if (onAuthLost != null) main.post(onAuthLost);
                                break;
                            }
                            continue;
                        }
                        if (status == 403 || status == 410) {
                            terminal = true;
                            handle.stopped = true;
                            if (status == 410) {
                                final JSONObject expiredEvt = new JSONObject();
                                try { expiredEvt.put("type", "expired"); } catch (Exception ignored) { }
                                main.post(new Runnable() {
                                    public void run() {
                                        onLine.line(expiredEvt);
                                    }
                                });
                            }
                            break;
                        }
                        if (status >= 400) throw new IOException("stream " + status);
                        BufferedReader reader = new BufferedReader(
                                new InputStreamReader(conn.getInputStream(), "UTF-8"));
                        String line;
                        while (!handle.stopped && (line = reader.readLine()) != null) {
                            if (line.trim().length() == 0) continue;
                            received = true;
                            failures = 0;
                            try {
                                final JSONObject event = new JSONObject(line);
                                main.post(new Runnable() {
                                    public void run() {
                                        if (!handle.stopped) onLine.line(event);
                                    }
                                });
                            } catch (Exception ignored) { }
                        }
                    } catch (Exception ignored) {
                        /* fall through to exponential backoff unless stopped */
                    } finally {
                        handle.connection = null;
                        if (conn != null) {
                            try { conn.disconnect(); } catch (Exception ignored) { }
                        }
                    }
                    if (!handle.stopped && !terminal) {
                        long delay = received ? 150L : Math.min(1000L * (1L << Math.min(failures, 4)), 30000L);
                        if (!received) failures += 1;
                        try { Thread.sleep(delay); } catch (InterruptedException ignored) { }
                    }
                }
            }
        });
        thread.setDaemon(true);
        thread.start();
        return handle;
    }

    /* ----------------------------------------------------------- supabase */

    void ensureConfig() throws Exception {
        if (session.supabaseUrl.length() > 0 && session.supabaseKey.length() > 0) return;
        JSONObject config = http("GET", session.baseUrl + "/api/config", null, null, null);
        String url = config.optString("supabaseUrl", "");
        String key = config.optString("supabaseAnonKey", "");
        if (url.length() == 0 || key.length() == 0) {
            throw new Err("Cove isn't connected to its login service yet.", 500);
        }
        session.supabaseUrl = url.replaceAll("/+$", "");
        session.supabaseKey = key;
        session.save(app);
    }

    private JSONObject supabase(String path, JSONObject body, String bearer) throws Exception {
        String url = session.supabaseUrl.replaceAll("/+$", "") + "/auth/v1" + path;
        return http("POST", url, body, bearer, session.supabaseKey);
    }

    private void adopt(JSONObject data, String email, boolean remember) throws Exception {
        String token = data.optString("access_token", "");
        JSONObject user = data.optJSONObject("user");
        String id = user == null ? "" : user.optString("id", "");
        if (token.length() == 0) throw new Err("The login service didn't return a session.", 500);

        session.accessToken = token;
        session.refreshToken = data.optString("refresh_token", session.refreshToken);
        long seconds = data.optLong("expires_in", 3600L);
        if (seconds <= 0) seconds = 3600L;
        session.expiresAt = System.currentTimeMillis() + seconds * 1000L;
        if (id.length() > 0) session.userId = id;
        String accountEmail = user == null ? "" : user.optString("email", "");
        if (accountEmail.length() > 0) session.email = accountEmail;
        else if (email != null && email.length() > 0) session.email = email;
        session.remember = remember;
        if (remember) {
            session.save(app);
            session.rememberAccount(app);
        } else {
            session.clearPersistedAuth(app);
        }
    }

    boolean refreshQuietly() {
        synchronized (refreshLock) {
            if (session.refreshToken == null || session.refreshToken.length() == 0) return false;
            try {
                ensureConfig();
                JSONObject body = new JSONObject().put("refresh_token", session.refreshToken);
                JSONObject data = supabase("/token?grant_type=refresh_token", body, null);
                adopt(data, null, session.remember);
                return true;
            } catch (Exception error) {
                return false;
            }
        }
    }

    void login(final String email, final String password, final Done done) {
        login(email, password, true, done);
    }

    void login(final String email, final String password, final boolean remember, final Done done) {
        exec0(new Block() {
            public JSONObject run() throws Exception {
                ensureConfig();
                JSONObject data = supabase("/token?grant_type=password",
                        new JSONObject().put("email", email).put("password", password), null);
                adopt(data, email, remember);
                return data;
            }
        }, done);
    }

    /** Changes the signed-in account's password through Supabase Auth. */
    void setPassword(final String password, final Done done) {
        exec0(new Block() {
            public JSONObject run() throws Exception {
                ensureConfig();
                return http("PUT", session.supabaseUrl.replaceAll("/+$", "") + "/auth/v1/user",
                        new JSONObject().put("password", password), session.accessToken,
                        session.supabaseKey);
            }
        }, done);
    }

    void recoverPassword(final String email, final Done done) {
        exec0(new Block() {
            public JSONObject run() throws Exception {
                ensureConfig();
                return supabase("/recover", new JSONObject().put("email", email), null);
            }
        }, done);
    }

    void resendVerification(final String email, final Done done) {
        exec0(new Block() {
            public JSONObject run() throws Exception {
                ensureConfig();
                return supabase("/resend", new JSONObject().put("type", "signup").put("email", email), null);
            }
        }, done);
    }

    /** Uploads image or attachment bytes with an optional filename header. */
    void upload(final String path, final byte[] bytes, final String type, final Done done) {
        upload(path, bytes, type, null, done);
    }

    void upload(final String path, final byte[] bytes, final String type, final String fileName,
                final Done done) {
        exec0(new Block() {
            public JSONObject run() throws Exception {
                if (session.expiresAt > 0
                        && session.expiresAt - System.currentTimeMillis() < 60000L) {
                    refreshQuietly();
                }
                String url = session.baseUrl + path;
                try {
                    return httpBytes(url, bytes, type, fileName, session.accessToken);
                } catch (Err first) {
                    if (first.status == 401 && refreshQuietly()) {
                        return httpBytes(url, bytes, type, fileName, session.accessToken);
                    }
                    throw first;
                }
            }
        }, done);
    }

    private JSONObject httpBytes(String url, byte[] payload, String type, String fileName, String bearer)
            throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("accept", "application/json");
            conn.setRequestProperty("x-cove-platform", "android");
            if (session.deviceId != null && session.deviceId.length() > 0) {
                conn.setRequestProperty("x-cove-device", session.deviceId);
            }
            conn.setRequestProperty("content-type", type == null ? "application/octet-stream" : type);
            if (fileName != null && fileName.length() > 0) {
                conn.setRequestProperty("x-file-name", enc(fileName));
            }
            if (bearer != null && bearer.length() > 0) {
                conn.setRequestProperty("authorization", "Bearer " + bearer);
            }
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(payload.length);
            OutputStream out = conn.getOutputStream();
            try {
                out.write(payload);
                out.flush();
            } finally {
                try { out.close(); } catch (IOException ignored) { }
            }

            int status = conn.getResponseCode();
            String text;
            try {
                InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                text = in == null ? "" : readAll(in);
            } catch (IOException error) {
                text = "";
            }
            JSONObject json = null;
            if (text != null && text.trim().length() > 0) {
                try { json = new JSONObject(text); } catch (Exception ignored) { json = null; }
            }
            if (status >= 400) throw new Err(errorMessage(json, text, status), status);
            return json == null ? new JSONObject() : json;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    void signup(final String email, final String password, final Done done) {
        exec0(new Block() {
            public JSONObject run() throws Exception {
                ensureConfig();
                JSONObject pre = http("POST", session.baseUrl + "/api/auth/email-check",
                        new JSONObject().put("email", email), null, null);
                if (!pre.optBoolean("allowed", true)) {
                    throw new Err(pre.optString("error", "That email address is not allowed."), 403);
                }
                JSONObject data = supabase("/signup",
                        new JSONObject().put("email", email).put("password", password), null);
                if (data.optString("access_token", "").length() > 0) {
                    adopt(data, email, true);
                    return data;
                }
                throw new Err("Account created. Confirm the email we sent, then log in.", 200);
            }
        }, done);
    }

    /** Clears this device's presence without waiting for the heartbeat to expire. */
    void presenceOffline() {
        final String token = session.accessToken;
        if (token == null || token.length() == 0) return;
        final String url = session.baseUrl + "/api/presence/offline";
        background(new Runnable() {
            public void run() {
                try {
                    http("POST", url, new JSONObject(), token, null);
                } catch (Exception ignored) { }
            }
        });
    }

    void logout() {
        final String token = session.accessToken;
        final String uid = session.userId;
        session.clearActive(app);
        session.removeAccount(app, uid);
        if (token != null && token.length() > 0) {
            background(new Runnable() {
                public void run() {
                    try {
                        http("POST", session.supabaseUrl + "/auth/v1/logout", new JSONObject(), token,
                                session.supabaseKey);
                    } catch (Exception ignored) { }
                }
            });
        }
    }

    private interface Block {
        JSONObject run() throws Exception;
    }

    private void exec0(final Block block, final Done done) {
        pool.execute(new Runnable() {
            public void run() {
                try {
                    deliver(done, block.run());
                } catch (Exception error) {
                    deliverFail(done, error);
                }
            }
        });
    }

    private static String enc(String value) {
        try {
            return URLEncoder.encode(value, "UTF-8");
        } catch (Exception error) {
            return value;
        }
    }
}
