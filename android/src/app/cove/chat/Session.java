package app.cove.chat;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.UUID;

/**
 * The signed-in Supabase session plus the API base URL.
 *
 * Only session material (access/refresh tokens) is kept — never a password.
 * Saved accounts live in the app-private SharedPreferences file so switching
 * accounts never needs the credentials again, and signing out removes only the
 * account being signed out.
 */
final class Session {

    String baseUrl = "";
    String supabaseUrl = "";
    String supabaseKey = "";
    String accessToken = "";
    String refreshToken = "";
    String userId = "";
    String email = "";
    long expiresAt = 0L;
    boolean remember = true;
    String accountDisplay = "";
    String accountAvatar = "";
    String theme = "dark";
    String accent = "violet";
    String layout = "comfortable";
    boolean sound = true;
    boolean dndEnabled = false;
    String dndStart = "22:00";
    String dndEnd = "07:00";
    /** Stable per-install id, so presence can be tracked per device. */
    String deviceId = "";

    static String normalizeBase(String url) {
        if (url == null) return "";
        String trimmed = url.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }

    static String defaultBase(Context context) {
        if (context == null) return "";
        try {
            return normalizeBase(context.getString(R.string.cove_base_url));
        } catch (Exception ignored) {
            return "";
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("cove", Context.MODE_PRIVATE);
    }

    static Session load(Context context) {
        SharedPreferences p = prefs(context);
        Session s = new Session();
        String configured = defaultBase(context);
        String prevDefault = normalizeBase(p.getString("default_base", ""));
        String storedBase = normalizeBase(p.getString("base", ""));
        boolean defaultChanged = configured.length() > 0 && !configured.equals(prevDefault);
        String base = storedBase;
        if (base.length() == 0 || (defaultChanged && (prevDefault.length() == 0 || base.equals(prevDefault)))) {
            base = configured;
            SharedPreferences.Editor ed = p.edit().putString("default_base", configured);
            if (base.length() > 0) ed.putString("base", base);
            if (storedBase.length() > 0 && !base.equals(storedBase)) {
                ed.remove("sbUrl").remove("sbKey");
            }
            ed.apply();
        } else if (defaultChanged) {
            p.edit().putString("default_base", configured).apply();
        }
        s.baseUrl = base;
        s.supabaseUrl = p.getString("sbUrl", "");
        s.supabaseKey = p.getString("sbKey", "");
        s.accessToken = p.getString("token", "");
        s.refreshToken = p.getString("refresh", "");
        s.userId = p.getString("uid", "");
        s.email = p.getString("email", "");
        s.expiresAt = p.getLong("expires", 0L);
        s.remember = p.getBoolean("remember", true);
        s.accountDisplay = p.getString("display", "");
        s.accountAvatar = p.getString("avatar", "");
        s.theme = p.getString("theme", "dark");
        s.accent = p.getString("accent", "violet");
        s.layout = p.getString("layout", "comfortable");
        s.sound = p.getBoolean("sound", true);
        s.dndEnabled = p.getBoolean("dndEnabled", false);
        s.dndStart = p.getString("dndStart", "22:00");
        s.dndEnd = p.getString("dndEnd", "07:00");
        s.deviceId = p.getString("deviceId", "");
        if (s.deviceId == null || s.deviceId.length() < 6) {
            s.deviceId = UUID.randomUUID().toString().replace("-", "");
            p.edit().putString("deviceId", s.deviceId).apply();
        }
        // Older builds could persist an email or a null_ placeholder as the
        // display name. Never let that become a visible identity again.
        if (s.accountDisplay == null || s.accountDisplay.indexOf('@') > 0
                || "null".equalsIgnoreCase(s.accountDisplay)
                || "undefined".equalsIgnoreCase(s.accountDisplay)
                || s.accountDisplay.toLowerCase(java.util.Locale.US).startsWith("null_")
                || s.accountDisplay.toLowerCase(java.util.Locale.US).startsWith("undefined_")) {
            s.accountDisplay = "";
        }
        return s;
    }

    void save(Context context) {
        prefs(context).edit()
                .putString("base", baseUrl)
                .putString("sbUrl", supabaseUrl)
                .putString("sbKey", supabaseKey)
                .putString("token", accessToken)
                .putString("refresh", refreshToken)
                .putString("uid", userId)
                .putString("email", email)
                .putLong("expires", expiresAt)
                .putBoolean("remember", remember)
                .putString("display", accountDisplay)
                .putString("avatar", accountAvatar)
                .putString("theme", theme)
                .putString("accent", accent)
                .putString("layout", layout)
                .putBoolean("sound", sound)
                .putBoolean("dndEnabled", dndEnabled)
                .putString("dndStart", dndStart == null ? "22:00" : dndStart)
                .putString("dndEnd", dndEnd == null ? "07:00" : dndEnd)
                .putString("deviceId", deviceId)
                .apply();
    }

    /** Switches the configured server URL and clears cached Supabase config so /api/config re-fetches. */
    void setBaseUrl(Context context, String next) {
        String normalized = normalizeBase(next);
        if (normalized.length() == 0) normalized = defaultBase(context);
        baseUrl = normalized;
        supabaseUrl = "";
        supabaseKey = "";
        if (context != null) {
            prefs(context).edit()
                    .putString("base", baseUrl)
                    .remove("sbUrl")
                    .remove("sbKey")
                    .apply();
        }
    }

    void clearPersistedAuth(Context context) {
        prefs(context).edit()
                .putString("base", baseUrl)
                .putString("sbUrl", supabaseUrl)
                .putString("sbKey", supabaseKey)
                .remove("token")
                .remove("refresh")
                .remove("uid")
                .remove("email")
                .putLong("expires", 0L)
                .putBoolean("remember", false)
                .putString("deviceId", deviceId)
                .apply();
    }

    String guestToken = "";
    String guestSpaceId = "";
    String guestSpaceName = "";
    String guestDisplayName = "";

    boolean isGuest() {
        return guestToken != null && guestToken.startsWith("guest_");
    }

    void setGuestSession(String token, String spaceId, String spaceName, String displayName) {
        this.guestToken = token != null ? token : "";
        this.guestSpaceId = spaceId != null ? spaceId : "";
        this.guestSpaceName = spaceName != null ? spaceName : "";
        this.guestDisplayName = displayName != null ? displayName : "";
    }

    void clearGuestSession() {
        this.guestToken = "";
        this.guestSpaceId = "";
        this.guestSpaceName = "";
        this.guestDisplayName = "";
    }

    boolean signedIn() {
        if (isGuest()) return true;
        return accessToken != null && accessToken.length() > 0
                && userId != null && userId.length() > 0;
    }

    String displayName() {
        if (isGuest() && guestDisplayName != null && guestDisplayName.length() > 0) return guestDisplayName;
        if (accountDisplay != null && accountDisplay.length() > 0) return accountDisplay;
        // Authentication email is account data, not a display name. Screens
        // paint this neutral label and replace it when the profile arrives.
        return "You";
    }

    /* ------------------------------------------------------ saved accounts */

    JSONArray accounts(Context context) {
        String raw = prefs(context).getString("accounts", "");
        if (raw == null || raw.length() == 0) return new JSONArray();
        try {
            return new JSONArray(raw);
        } catch (Exception error) {
            return new JSONArray();
        }
    }

    private void writeAccounts(Context context, JSONArray list) {
        prefs(context).edit().putString("accounts", list.toString()).apply();
    }

    JSONObject account(Context context, String uid) {
        JSONArray list = accounts(context);
        for (int i = 0; i < list.length(); i += 1) {
            JSONObject entry = list.optJSONObject(i);
            if (entry != null && uid.equals(entry.optString("uid", ""))) return entry;
        }
        return null;
    }

    /** Copies the active session into the saved list (no duplicate rows). */
    void rememberAccount(Context context) {
        if (!signedIn() || refreshToken == null || refreshToken.length() == 0) return;
        JSONArray list = accounts(context);
        JSONArray next = new JSONArray();
        for (int i = 0; i < list.length(); i += 1) {
            JSONObject entry = list.optJSONObject(i);
            if (entry != null && !userId.equals(entry.optString("uid", ""))) next.put(entry);
        }
        try {
            JSONObject entry = new JSONObject();
            entry.put("uid", userId);
            entry.put("email", email);
            entry.put("access", accessToken);
            entry.put("refresh", refreshToken);
            entry.put("expires", expiresAt);
            entry.put("display", displayName());
            entry.put("avatar", accountAvatar == null ? "" : accountAvatar);
            next.put(entry);
        } catch (Exception ignored) {
            return;
        }
        writeAccounts(context, next);
    }

    /** Restores a saved account as the active session. Returns false if gone. */
    boolean switchTo(Context context, String uid) {
        JSONObject entry = account(context, uid);
        if (entry == null) return false;
        String refresh = entry.optString("refresh", "");
        if (refresh.length() == 0) return false;
        accessToken = entry.optString("access", "");
        refreshToken = refresh;
        expiresAt = entry.optLong("expires", 0L);
        email = entry.optString("email", "");
        userId = uid;
        accountDisplay = entry.optString("display", "");
        accountAvatar = entry.optString("avatar", "");
        save(context);
        return true;
    }

    void removeAccount(Context context, String uid) {
        if (uid == null || uid.length() == 0) return;
        JSONArray list = accounts(context);
        JSONArray next = new JSONArray();
        for (int i = 0; i < list.length(); i += 1) {
            JSONObject entry = list.optJSONObject(i);
            if (entry != null && !uid.equals(entry.optString("uid", ""))) next.put(entry);
        }
        writeAccounts(context, next);
    }

    /** Keeps the saved row's name/picture current after a profile edit. */
    void updateProfile(Context context, String display, String avatar) {
        String clean = display == null ? "" : display.trim();
        if (clean.length() > 0 && clean.indexOf('@') < 0
                && !"null".equalsIgnoreCase(clean) && !"undefined".equalsIgnoreCase(clean)
                && !clean.toLowerCase(java.util.Locale.US).startsWith("null_")
                && !clean.toLowerCase(java.util.Locale.US).startsWith("undefined_")) {
            accountDisplay = clean;
        }
        if (avatar != null) accountAvatar = avatar;
        save(context);
        if (remember) rememberAccount(context);
    }

    /** Ends the active session but leaves other saved accounts alone. */
    static boolean allSpaceNotificationsEnabled(Context context) {
        return prefs(context).getBoolean("notif_all_spaces", true);
    }

    static void setAllSpaceNotifications(Context context, boolean enabled) {
        prefs(context).edit().putBoolean("notif_all_spaces", enabled).apply();
    }

    static boolean spaceNotificationEnabled(Context context, String slug) {
        if (!allSpaceNotificationsEnabled(context)) return false;
        if ("muted".equals(spaceLevel(context, slug))) return false;
        return prefs(context).getBoolean("notif_space_" + slug, true);
    }

    static void setSpaceNotification(Context context, String slug, boolean enabled) {
        prefs(context).edit().putBoolean("notif_space_" + slug, enabled).apply();
    }

    static String spaceLevel(Context context, String slug) {
        String v = prefs(context).getString("notif_level_" + slug, "all");
        return ("mentions".equals(v) || "muted".equals(v)) ? v : "all";
    }

    static void setSpaceLevel(Context context, String slug, String level) {
        String clean = ("mentions".equals(level) || "muted".equals(level)) ? level : "all";
        prefs(context).edit().putString("notif_level_" + slug, clean).apply();
    }

    static String friendLevel(Context context, String accountId) {
        String v = prefs(context).getString("notif_friend_level_" + accountId, "all");
        return "muted".equals(v) ? "muted" : "all";
    }

    static void setFriendLevel(Context context, String accountId, String level) {
        String clean = "muted".equals(level) ? "muted" : "all";
        prefs(context).edit().putString("notif_friend_level_" + accountId, clean).apply();
    }

    static boolean isQuietHoursNow(Context context) {
        SharedPreferences p = prefs(context);
        if (!p.getBoolean("dndEnabled", false)) return false;
        int start = parseHhMm(p.getString("dndStart", "22:00"), 22 * 60);
        int end = parseHhMm(p.getString("dndEnd", "07:00"), 7 * 60);
        java.util.Calendar cal = java.util.Calendar.getInstance();
        int cur = cal.get(java.util.Calendar.HOUR_OF_DAY) * 60 + cal.get(java.util.Calendar.MINUTE);
        if (start == end) return true;
        return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
    }

    private static int parseHhMm(String hhmm, int fallback) {
        if (hhmm == null) return fallback;
        String[] parts = hhmm.trim().split(":");
        if (parts.length != 2) return fallback;
        try {
            int h = Math.max(0, Math.min(23, Integer.parseInt(parts[0])));
            int m = Math.max(0, Math.min(59, Integer.parseInt(parts[1])));
            return h * 60 + m;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    static boolean shouldAlertSpaceMessage(Context context, String slug, String text, String myName) {
        if (!allSpaceNotificationsEnabled(context)) return false;
        if (!spaceSoundEnabled(context, slug)) return false;
        if (isQuietHoursNow(context)) return false;
        String lvl = spaceLevel(context, slug);
        if ("muted".equals(lvl)) return false;
        if ("mentions".equals(lvl)) {
            String low = text == null ? "" : text.toLowerCase(java.util.Locale.US);
            String me = myName == null ? "" : myName.trim().toLowerCase(java.util.Locale.US);
            if (me.length() == 0) return false;
            return low.contains("@" + me) || low.contains("@everyone");
        }
        return true;
    }

    static boolean shouldAlertDmMessage(Context context, String accountId) {
        if (!friendSound(context, accountId)) return false;
        if ("muted".equals(friendLevel(context, accountId))) return false;
        return !isQuietHoursNow(context);
    }

    /** Persistent per-account drafts (cove_drafts), kept separate for Space / Temp / DM. */
    private static SharedPreferences draftPrefs(Context context) {
        return context.getSharedPreferences("cove_drafts", Context.MODE_PRIVATE);
    }

    private static String scopedDraftKey(Context context, String targetKey) {
        String uid = prefs(context).getString("uid", "");
        if (uid == null || uid.length() == 0) uid = "anon";
        return uid + "::" + (targetKey == null ? "" : targetKey);
    }

    static String loadDraft(Context context, String targetKey) {
        if (context == null || targetKey == null || targetKey.length() == 0) return "";
        return draftPrefs(context).getString(scopedDraftKey(context, targetKey), "");
    }

    static void saveDraft(Context context, String targetKey, String text) {
        if (context == null || targetKey == null || targetKey.length() == 0) return;
        String key = scopedDraftKey(context, targetKey);
        if (text == null || text.trim().length() == 0) {
            draftPrefs(context).edit().remove(key).apply();
        } else {
            draftPrefs(context).edit().putString(key, text).apply();
        }
    }

    static void clearDraft(Context context, String targetKey) {
        if (context == null || targetKey == null || targetKey.length() == 0) return;
        draftPrefs(context).edit().remove(scopedDraftKey(context, targetKey)).apply();
    }

    static boolean spaceBadgeEnabled(Context context, String slug) {
        if (!allSpaceNotificationsEnabled(context)) return false;
        if ("muted".equals(spaceLevel(context, slug))) return false;
        return prefs(context).getBoolean("notif_badge_" + slug, true);
    }

    static boolean spaceSoundEnabled(Context context, String slug) {
        if (!allSpaceNotificationsEnabled(context)) return false;
        if ("muted".equals(spaceLevel(context, slug))) return false;
        return prefs(context).getBoolean("notif_sound_" + slug, true);
    }

    static void setSpaceBadge(Context context, String slug, boolean enabled) {
        prefs(context).edit().putBoolean("notif_badge_" + slug, enabled).apply();
    }

    static void setSpaceSound(Context context, String slug, boolean enabled) {
        prefs(context).edit().putBoolean("notif_sound_" + slug, enabled).apply();
    }

    static boolean friendBadge(Context context, String accountId) {
        return prefs(context).getBoolean("notif_friend_badge_" + accountId, true);
    }

    static boolean friendSound(Context context, String accountId) {
        return prefs(context).getBoolean("notif_friend_sound_" + accountId, true);
    }

    static void setFriendBadge(Context context, String accountId, boolean enabled) {
        prefs(context).edit().putBoolean("notif_friend_badge_" + accountId, enabled).apply();
    }

    static void setFriendSound(Context context, String accountId, boolean enabled) {
        prefs(context).edit().putBoolean("notif_friend_sound_" + accountId, enabled).apply();
    }

    /** Syncs per-space notification preferences from GET /api/prefs/spaces. */
    static void syncSpacePrefs(Context context, JSONObject spaces) {
        if (spaces == null) return;
        SharedPreferences.Editor ed = prefs(context).edit();
        java.util.Iterator<String> keys = spaces.keys();
        while (keys.hasNext()) {
            String slug = keys.next();
            JSONObject obj = spaces.optJSONObject(slug);
            if (obj == null) continue;
            boolean badge = obj.optBoolean("badge", true);
            boolean sound = obj.optBoolean("sound", true);
            String level = obj.optString("level", "");
            if (level.length() == 0) level = (!badge && !sound) ? "muted" : "all";
            ed.putBoolean("notif_badge_" + slug, badge);
            ed.putBoolean("notif_sound_" + slug, sound);
            ed.putBoolean("notif_space_" + slug, badge || sound);
            ed.putString("notif_level_" + slug, ("mentions".equals(level) || "muted".equals(level)) ? level : "all");
        }
        ed.apply();
    }

    /** Syncs per-friend notification preferences from GET /api/prefs/friends. */
    static void syncFriendPrefs(Context context, JSONObject friends) {
        if (friends == null) return;
        SharedPreferences.Editor ed = prefs(context).edit();
        java.util.Iterator<String> keys = friends.keys();
        while (keys.hasNext()) {
            String accountId = keys.next();
            JSONObject obj = friends.optJSONObject(accountId);
            if (obj == null) continue;
            boolean badge = obj.optBoolean("badge", true);
            boolean sound = obj.optBoolean("sound", true);
            String level = obj.optString("level", "");
            if (level.length() == 0) level = (!badge && !sound) ? "muted" : "all";
            ed.putBoolean("notif_friend_badge_" + accountId, badge);
            ed.putBoolean("notif_friend_sound_" + accountId, sound);
            ed.putString("notif_friend_level_" + accountId, "muted".equals(level) ? "muted" : "all");
        }
        ed.apply();
    }

    /** Last screen for this account, restored on the next app launch. */
    static JSONObject lastLocation(Context context) {
        String key = "last_location_" + prefs(context).getString("uid", "");
        try {
            return new JSONObject(prefs(context).getString(key, "{}"));
        } catch (Exception error) {
            return new JSONObject();
        }
    }

    static void rememberLocation(Context context, String kind, String id, String name) {
        String uid = prefs(context).getString("uid", "");
        if (uid == null || uid.length() == 0) return;
        try {
            JSONObject location = new JSONObject();
            location.put("kind", kind);
            location.put("id", id == null ? "" : id);
            location.put("name", name == null ? "" : name);
            prefs(context).edit()
                    .putString("last_location_" + uid, location.toString())
                    .apply();
        } catch (Exception ignored) { }
    }

    void clearActive(Context context) {
        accessToken = "";
        refreshToken = "";
        userId = "";
        email = "";
        expiresAt = 0L;
        accountDisplay = "";
        accountAvatar = "";
        DataCache.clearAll();
        prefs(context).edit()
                .remove("token")
                .remove("refresh")
                .remove("uid")
                .remove("email")
                .remove("expires")
                .remove("display")
                .remove("avatar")
                .apply();
        save(context);
    }
}
