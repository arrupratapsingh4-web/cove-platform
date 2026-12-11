package app.cove.chat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * Small, account-scoped memory cache. Screens paint this immediately and then
 * refresh from the Worker; it is never written to disk and never survives a
 * process restart. Keys include the signed-in account so switching accounts
 * cannot show the previous account's data.
 */
final class DataCache {

    private static final Map<String, JSONArray> ARRAYS = new HashMap<String, JSONArray>();
    private static final Map<String, JSONObject> OBJECTS = new HashMap<String, JSONObject>();

    private DataCache() { }

    private static String key(Session session, String name) {
        return (session == null ? "" : session.userId) + ":" + name;
    }

    static synchronized JSONArray array(Session session, String name) {
        JSONArray value = ARRAYS.get(key(session, name));
        if (value == null) return null;
        try {
            return new JSONArray(value.toString());
        } catch (Exception error) {
            return null;
        }
    }

    static synchronized void putArray(Session session, String name, JSONArray value) {
        if (value == null) return;
        try {
            ARRAYS.put(key(session, name), new JSONArray(value.toString()));
        } catch (Exception ignored) { }
    }

    static synchronized JSONObject object(Session session, String name) {
        JSONObject value = OBJECTS.get(key(session, name));
        return clone(value);
    }

    static synchronized void putObject(Session session, String name, JSONObject value) {
        if (value != null) OBJECTS.put(key(session, name), clone(value));
    }

    static JSONObject profile(Session session, String accountId) {
        return object(session, "profile:" + accountId);
    }

    static void putProfile(Session session, String accountId, JSONObject profile) {
        putObject(session, "profile:" + accountId, profile);
    }

    /** Keeps the Spaces list and the open space's icon in sync after an upload. */
    static synchronized void updateSpaceIcon(Session session, String slug, String iconUrl) {
        String name = key(session, "spaces");
        JSONArray current = ARRAYS.get(name);
        if (current == null) return;
        try {
            JSONArray next = new JSONArray(current.toString());
            for (int i = 0; i < next.length(); i += 1) {
                JSONObject space = next.optJSONObject(i);
                if (space != null && slug.equals(space.optString("id", ""))) {
                    space.put("iconUrl", iconUrl == null ? "" : iconUrl);
                }
            }
            ARRAYS.put(name, next);
        } catch (Exception ignored) { }
    }

    static void clearAll() {
        synchronized (DataCache.class) {
            ARRAYS.clear();
            OBJECTS.clear();
        }
    }

    private static JSONObject clone(JSONObject value) {
        if (value == null) return null;
        try {
            return new JSONObject(value.toString());
        } catch (Exception error) {
            return null;
        }
    }
}
