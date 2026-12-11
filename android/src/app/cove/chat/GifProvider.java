package app.cove.chat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Client-side GIF provider calls for the native picker.
 *
 * GIPHY requires its Search API to be called from the client, so the Android
 * app calls api.giphy.com directly with the Android key handed out by
 * /api/gif-config. The rules match the web picker exactly:
 *
 *   - the query is sent verbatim; nothing is rewritten or expanded;
 *   - an empty query is the only case that requests trending;
 *   - a provider error stays an error — no random/other-catalogue fallback;
 *   - rating is requested as {@code pg} and responses above g/pg are dropped;
 *   - provider order is preserved and duplicates are removed by id.
 */
final class GifProvider {

    private static final String GIPHY_BASE = "https://api.giphy.com/v1";
    private static final String TENOR_BASE = "https://tenor.googleapis.com/v2";
    private static final Set<String> ALLOWED_RATINGS = new HashSet<String>();

    static {
        ALLOWED_RATINGS.add("g");
        ALLOWED_RATINGS.add("pg");
    }

    private GifProvider() { }

    static final class Item {
        String provider;
        String providerId;
        String title;
        String preview;
        String url;
        String mp4;
        String webp;
        String pageUrl;
        String onclick;
        int width;
        int height;

        JSONObject toMedia() {
            JSONObject media = new JSONObject();
            try {
                media.put("kind", "gif");
                media.put("provider", provider);
                media.put("providerId", providerId);
                media.put("name", title.length() > 0 ? title : "GIF");
                media.put("url", url);
                media.put("preview", preview.length() > 0 ? preview : url);
                if (mp4.length() > 0) media.put("mp4", mp4);
                if (webp.length() > 0) media.put("webp", webp);
                if (pageUrl.length() > 0) media.put("pageUrl", pageUrl);
                if (width > 0) media.put("width", width);
                if (height > 0) media.put("height", height);
                if (onclick.length() > 0) {
                    JSONObject analytics = new JSONObject();
                    analytics.put("onclick", onclick);
                    media.put("analytics", analytics);
                }
            } catch (Exception ignored) { }
            return media;
        }
    }

    static final class Page {
        final List<Item> items = new ArrayList<Item>();
        String next;
        String error;
    }

    static String enc(String value) {
        try {
            return URLEncoder.encode(value == null ? "" : value, "UTF-8").replace("+", "%20");
        } catch (Exception error) {
            return "";
        }
    }

    static String giphyUrl(String key, String query, int offset, int limit) {
        String kind = query == null || query.length() == 0 ? "trending" : "search";
        StringBuilder url = new StringBuilder(GIPHY_BASE).append("/gifs/").append(kind)
                .append("?api_key=").append(enc(key))
                .append("&limit=").append(limit)
                .append("&offset=").append(Math.max(0, offset))
                .append("&rating=pg")
                .append("&fields=id,title,url,rating,analytics,images.original,images.downsized,"
                        + "images.downsized_medium,images.fixed_width,images.preview,images.original_mp4");
        if ("search".equals(kind)) url.append("&q=").append(enc(query));
        return url.toString();
    }

    static String giphySuggestionsUrl(String key, String query) {
        return GIPHY_BASE + "/gifs/search/tags?api_key=" + enc(key) + "&q=" + enc(query);
    }

    static String giphyTrendingSearchesUrl(String key) {
        return GIPHY_BASE + "/trending/searches?api_key=" + enc(key);
    }

    static String tenorUrl(String key, String clientKey, String query, String pos, int limit) {
        String kind = query == null || query.length() == 0 ? "featured" : "search";
        StringBuilder url = new StringBuilder(TENOR_BASE).append("/").append(kind)
                .append("?key=").append(enc(key))
                .append("&client_key=").append(enc(clientKey))
                .append("&limit=").append(limit)
                .append("&contentfilter=high")
                .append("&media_filter=tinygif,gif,mp4");
        if ("search".equals(kind)) url.append("&q=").append(enc(query));
        if (pos != null && pos.length() > 0) url.append("&pos=").append(enc(pos));
        return url.toString();
    }

    /** Blocking GET; callers run this off the UI thread. */
    static String get(String url) throws Exception {
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setRequestProperty("accept", "application/json");
            conn.setRequestProperty("user-agent", "CoveChat/Android");
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new Api.Err(status == 401 || status == 403
                        ? "GIPHY rejected the API key."
                        : status == 429 ? "GIPHY's hourly limit was reached. Try again later."
                        : "GIF search returned " + status + ".", status);
            }
            in = conn.getInputStream();
            BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"));
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
            return body.toString();
        } finally {
            try { if (in != null) in.close(); } catch (Exception ignored) { }
            if (conn != null) conn.disconnect();
        }
    }

    static Page parseGiphy(String body, int offset) {
        Page page = new Page();
        List<Item> all = new ArrayList<Item>();
        try {
            JSONObject root = new JSONObject(body);
            JSONObject meta = root.optJSONObject("meta");
            if (meta != null && meta.optInt("status", 200) >= 400) {
                page.error = "GIPHY returned " + meta.optInt("status") + ".";
                return page;
            }
            JSONArray data = root.optJSONArray("data");
            if (data == null) return page;
            for (int i = 0; i < data.length(); i += 1) {
                JSONObject raw = data.optJSONObject(i);
                if (raw == null) continue;
                String rating = raw.optString("rating", "").toLowerCase();
                if (rating.length() > 0 && !ALLOWED_RATINGS.contains(rating)) continue;

                JSONObject images = raw.optJSONObject("images");
                if (images == null) continue;
                JSONObject preview = first(images, "fixed_width", "fixed_width_small", "downsized");
                JSONObject full = first(images, "downsized_medium", "downsized", "original");
                String previewUrl = preview == null ? "" : preview.optString("url", "");
                String fullUrl = full == null ? "" : full.optString("url", "");
                String url = fullUrl.length() > 0 ? fullUrl : previewUrl;
                if (url.length() == 0) continue;

                Item item = new Item();
                item.provider = "giphy";
                item.providerId = raw.optString("id", "");
                item.title = raw.optString("title", "");
                item.preview = previewUrl.length() > 0 ? previewUrl : url;
                item.url = url;
                JSONObject previewMp4 = images.optJSONObject("preview");
                String mp4 = previewMp4 == null ? "" : previewMp4.optString("mp4", "");
                if (mp4.length() == 0) {
                    JSONObject originalMp4 = images.optJSONObject("original_mp4");
                    mp4 = originalMp4 == null ? "" : originalMp4.optString("mp4", "");
                }
                item.mp4 = mp4;
                item.webp = preview == null ? "" : preview.optString("webp", "");
                item.pageUrl = raw.optString("url", "");
                item.width = preview == null ? 0 : preview.optInt("width", 0);
                item.height = preview == null ? 0 : preview.optInt("height", 0);
                JSONObject analytics = raw.optJSONObject("analytics");
                JSONObject onclick = analytics == null ? null : analytics.optJSONObject("onclick");
                item.onclick = onclick == null ? "" : onclick.optString("url", "");
                if (item.providerId.length() == 0) continue;
                all.add(item);
            }
            JSONObject pagination = root.optJSONObject("pagination");
            int total = pagination == null ? 0 : pagination.optInt("total_count", 0);
            int consumed = offset + data.length();
            if (data.length() > 0 && (total == 0 || consumed < total)) page.next = String.valueOf(consumed);
        } catch (Exception error) {
            page.error = "GIPHY returned an unexpected response.";
        }
        page.items.clear();
        page.items.addAll(dedupe(all));
        return page;
    }

    static Page parseTenor(String body) {
        Page page = new Page();
        List<Item> all = new ArrayList<Item>();
        try {
            JSONObject root = new JSONObject(body);
            JSONObject error = root.optJSONObject("error");
            if (error != null) {
                page.error = error.optString("message", "Tenor returned an error.");
                return page;
            }
            JSONArray results = root.optJSONArray("results");
            if (results == null) return page;
            for (int i = 0; i < results.length(); i += 1) {
                JSONObject raw = results.optJSONObject(i);
                if (raw == null) continue;
                JSONObject formats = raw.optJSONObject("media_formats");
                if (formats == null) continue;
                JSONObject tiny = formats.optJSONObject("tinygif");
                JSONObject full = formats.optJSONObject("gif");
                if (full == null) full = formats.optJSONObject("mediumgif");
                String preview = tiny == null ? "" : tiny.optString("url", "");
                String url = full == null ? "" : full.optString("url", "");
                if (url.length() == 0) url = preview;
                if (url.length() == 0) continue;

                Item item = new Item();
                item.provider = "tenor";
                item.providerId = raw.optString("id", "");
                item.title = raw.optString("content_description", raw.optString("title", ""));
                item.preview = preview.length() > 0 ? preview : url;
                item.url = url;
                JSONObject mp4 = formats.optJSONObject("mp4");
                item.mp4 = mp4 == null ? "" : mp4.optString("url", "");
                JSONObject webp = formats.optJSONObject("tinywebp");
                item.webp = webp == null ? "" : webp.optString("url", "");
                item.pageUrl = raw.optString("itemurl", "");
                item.onclick = "";
                JSONArray dims = tiny == null ? null : tiny.optJSONArray("dims");
                if (dims != null && dims.length() == 2) {
                    item.width = dims.optInt(0, 0);
                    item.height = dims.optInt(1, 0);
                }
                if (item.providerId.length() == 0) continue;
                all.add(item);
            }
            page.next = root.optString("next", "");
        } catch (Exception error) {
            page.error = "Tenor returned an unexpected response.";
        }
        page.items.clear();
        page.items.addAll(dedupe(all));
        return page;
    }

    static List<String> parseSuggestions(String body) {
        List<String> out = new ArrayList<String>();
        try {
            JSONArray data = new JSONObject(body).optJSONArray("data");
            if (data == null) return out;
            for (int i = 0; i < data.length() && out.size() < 8; i += 1) {
                Object entry = data.opt(i);
                String name = entry instanceof JSONObject ? ((JSONObject) entry).optString("name", "") : String.valueOf(entry);
                if (name.length() > 0) out.add(name);
            }
        } catch (Exception ignored) { }
        return out;
    }

    static List<String> parseTrendingSearches(String body) {
        List<String> out = new ArrayList<String>();
        try {
            JSONArray data = new JSONObject(body).optJSONArray("data");
            if (data == null) return out;
            for (int i = 0; i < data.length() && out.size() < 10; i += 1) {
                String term = String.valueOf(data.opt(i));
                if (term.length() > 0) out.add(term);
            }
        } catch (Exception ignored) { }
        return out;
    }

    /** Fire a GIPHY analytics pingback; failures are irrelevant to the user. */
    static void registerAction(String url) {
        if (url == null || url.length() == 0) return;
        try {
            get(url);
        } catch (Exception ignored) { }
    }

    private static JSONObject first(JSONObject images, String... names) {
        for (String name : names) {
            JSONObject value = images.optJSONObject(name);
            if (value != null) return value;
        }
        return null;
    }

    private static List<Item> dedupe(List<Item> items) {
        List<Item> out = new ArrayList<Item>();
        Set<String> seen = new HashSet<String>();
        for (Item item : items) {
            String key = item.provider + ":" + item.providerId;
            if (seen.contains(key)) continue;
            seen.add(key);
            out.add(item);
        }
        return out;
    }
}
