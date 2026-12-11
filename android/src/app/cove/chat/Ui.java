package app.cove.chat;

import android.app.Dialog;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Small helpers so every screen can be built in code without XML layouts. */
final class Ui {

    static int BG = 0xFF0E1116;
    static int PANEL = 0xFF161B24;
    static int FIELD = 0xFF1E2530;
    static int TEXT = 0xFFE9EDF5;
    static int MUTED = 0xFF8B96A8;
    static int ACCENT = 0xFF8B7CFF;
    static int ON_ACCENT = 0xFF0E1116;
    static int MINE = 0xFF5B4BD6;
    static int BUBBLE = 0xFF202733;
    static int OK = 0xFF4FE3C1;
    static int DANGER = 0xFFFF7C92;
    static int DIVIDER = 0xFF252D3A;
    static int CHIP_BG = 0x338B7CFF;
    static boolean LIGHT = false;
    static boolean COMPACT = false;

    static void applyAppearance(String theme, String layout) {
        applyAppearance(theme, "violet", layout, null);
    }

    static String resolveTheme(String theme, Context context) {
        String raw = theme == null ? "dark" : theme.trim().toLowerCase(Locale.US);
        if ("system".equals(raw)) {
            if (context != null) {
                int mode = context.getResources().getConfiguration().uiMode
                        & Configuration.UI_MODE_NIGHT_MASK;
                return mode == Configuration.UI_MODE_NIGHT_NO ? "light" : "dark";
            }
            return "dark";
        }
        return raw;
    }

    static String normalizeAccent(String accent) {
        String a = accent == null ? "violet" : accent.trim().toLowerCase(Locale.US);
        if ("ocean".equals(a) || "lavender".equals(a) || "emerald".equals(a)
                || "amber".equals(a) || "rose".equals(a)) {
            return a;
        }
        return "violet";
    }

    static void applyAppearance(String theme, String accent, String layout, Context context) {
        COMPACT = "compact".equalsIgnoreCase(layout);
        String resolved = resolveTheme(theme, context);
        if ("midnight".equals(resolved)) {
            LIGHT = false;
            BG = 0xFF060711;
            PANEL = 0xFF0B0D1B;
            FIELD = 0xFF12152A;
            TEXT = 0xFFF2F4FA;
            MUTED = 0xFF8B95AA;
            BUBBLE = 0xFF12152A;
            OK = 0xFF4FE3C1;
            DANGER = 0xFFFF7C92;
            DIVIDER = 0xFF1D223A;
        } else if ("amoled".equals(resolved)) {
            LIGHT = false;
            BG = 0xFF000000;
            PANEL = 0xFF070709;
            FIELD = 0xFF111217;
            TEXT = 0xFFEDF0F7;
            MUTED = 0xFF868E9E;
            BUBBLE = 0xFF111217;
            OK = 0xFF4FE3C1;
            DANGER = 0xFFFF7C92;
            DIVIDER = 0xFF1C1E26;
        } else if ("light".equals(resolved)) {
            LIGHT = true;
            BG = 0xFFF3F5FA;
            PANEL = 0xFFFFFFFF;
            FIELD = 0xFFE6EAF3;
            TEXT = 0xFF141824;
            MUTED = 0xFF5D677B;
            BUBBLE = 0xFFFFFFFF;
            OK = 0xFF0F9D7A;
            DANGER = 0xFFD93654;
            DIVIDER = 0xFFD9E0EC;
        } else {
            LIGHT = false;
            BG = 0xFF0E1116;
            PANEL = 0xFF161B24;
            FIELD = 0xFF1E2530;
            TEXT = 0xFFE9EDF5;
            MUTED = 0xFF8B96A8;
            BUBBLE = 0xFF202733;
            OK = 0xFF4FE3C1;
            DANGER = 0xFFFF7C92;
            DIVIDER = 0xFF252D3A;
        }
        String acc = normalizeAccent(accent);
        if ("ocean".equals(acc)) {
            ACCENT = LIGHT ? 0xFF0284C7 : 0xFF22D3EE;
            MINE = LIGHT ? 0xFF0284C7 : 0xFF0E7490;
            ON_ACCENT = LIGHT ? 0xFFFFFFFF : 0xFF071318;
            CHIP_BG = LIGHT ? 0x220284C7 : 0x3322D3EE;
        } else if ("lavender".equals(acc)) {
            ACCENT = LIGHT ? 0xFF7C3AED : 0xFFA78BFA;
            MINE = LIGHT ? 0xFF7C3AED : 0xFF6D28D9;
            ON_ACCENT = LIGHT ? 0xFFFFFFFF : 0xFF120C1F;
            CHIP_BG = LIGHT ? 0x227C3AED : 0x33A78BFA;
        } else if ("emerald".equals(acc)) {
            ACCENT = LIGHT ? 0xFF059669 : 0xFF34D399;
            MINE = LIGHT ? 0xFF059669 : 0xFF047857;
            ON_ACCENT = LIGHT ? 0xFFFFFFFF : 0xFF061B14;
            CHIP_BG = LIGHT ? 0x22059669 : 0x3334D399;
        } else if ("amber".equals(acc)) {
            ACCENT = LIGHT ? 0xFFD97706 : 0xFFFBBF24;
            MINE = LIGHT ? 0xFFD97706 : 0xFFB45309;
            ON_ACCENT = LIGHT ? 0xFFFFFFFF : 0xFF1C1202;
            CHIP_BG = LIGHT ? 0x22D97706 : 0x33FBBF24;
        } else if ("rose".equals(acc)) {
            ACCENT = LIGHT ? 0xFFE11D48 : 0xFFFB7185;
            MINE = LIGHT ? 0xFFE11D48 : 0xFFBE123C;
            ON_ACCENT = LIGHT ? 0xFFFFFFFF : 0xFF1F090E;
            CHIP_BG = LIGHT ? 0x22E11D48 : 0x33FB7185;
        } else {
            ACCENT = LIGHT ? 0xFF6B5CE7 : 0xFF8B7CFF;
            MINE = LIGHT ? 0xFF6B5CE7 : 0xFF5B4BD6;
            ON_ACCENT = LIGHT ? 0xFFFFFFFF : 0xFF0E1116;
            CHIP_BG = LIGHT ? 0x226B5CE7 : 0x338B7CFF;
        }
    }

    static void applyWindowBars(android.app.Activity activity) {
        if (activity == null || activity.getWindow() == null) return;
        android.view.Window w = activity.getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(PANEL);
        if (android.os.Build.VERSION.SDK_INT >= 23) {
            View decor = w.getDecorView();
            int flags = decor.getSystemUiVisibility();
            if (LIGHT) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (android.os.Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            } else {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (android.os.Build.VERSION.SDK_INT >= 26) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    private static final int[] PALETTE = {
            0xFF8B7CFF, 0xFF4FE3C1, 0xFFFFB35C, 0xFFFF7C92,
            0xFF6EC5FF, 0xFFC9E265, 0xFFE39BFF, 0xFF7FE0A0,
    };

    private Ui() { }

    static int dp(Context context, float value) {
        return (int) (value * context.getResources().getDisplayMetrics().density + 0.5f);
    }

    static GradientDrawable round(int color, float radiusPx) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(radiusPx);
        return drawable;
    }

    static GradientDrawable stroke(int color, int strokeColor, float radiusPx, Context context) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(radiusPx);
        drawable.setStroke(dp(context, 1), strokeColor);
        return drawable;
    }

    static LinearLayout col(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    static LinearLayout row(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    static TextView text(Context context, CharSequence value, float sp, int color) {
        TextView view = new TextView(context);
        view.setText(value);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        return view;
    }

    /** "online" or a meaningful "last seen" label from the server timestamp. */
    static String presenceLine(String status, long lastSeenAt) {
        if ("online".equals(status)) return "online";
        if (lastSeenAt <= 0) return "offline";
        long minutes = Math.max(0, (System.currentTimeMillis() - lastSeenAt) / 60000L);
        if (minutes < 1) return "last seen just now";
        if (minutes < 60) return "last seen " + minutes + "m ago";
        long hours = minutes / 60;
        if (hours < 24) return "last seen " + hours + "h ago";
        return "last seen " + (hours / 24) + "d ago";
    }

    static TextView bold(Context context, CharSequence value, float sp, int color) {
        TextView view = text(context, value, sp, color);
        view.setTypeface(Typeface.DEFAULT_BOLD);
        return view;
    }

    static EditText input(Context context, String hint) {
        EditText field = new EditText(context);
        field.setHint(hint);
        field.setHintTextColor(MUTED);
        field.setTextColor(TEXT);
        field.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f);
        field.setBackground(round(FIELD, dp(context, 12)));
        field.setPadding(dp(context, 14), dp(context, 11), dp(context, 14), dp(context, 11));
        field.setInputType(InputType.TYPE_CLASS_TEXT);
        return field;
    }

    static TextView button(Context context, String label, int background, int foreground) {
        TextView view = text(context, label, 14f, foreground);
        view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setGravity(Gravity.CENTER);
        view.setMinHeight(dp(context, 48));
        view.setMinimumHeight(dp(context, 48));
        view.setBackground(round(background, dp(context, 12)));
        view.setPadding(dp(context, 16), dp(context, 10), dp(context, 16), dp(context, 10));
        view.setClickable(true);
        view.setFocusable(true);
        return view;
    }

    /** Ensures small interactive icons meet the 48dp accessibility touch target. */
    static void minTouchTarget(View view, Context context) {
        int size = dp(context, 48);
        view.setMinimumWidth(size);
        view.setMinimumHeight(size);
        if (view instanceof TextView) {
            ((TextView) view).setMinWidth(size);
            ((TextView) view).setMinHeight(size);
        }
        view.setClickable(true);
        view.setFocusable(true);
    }

    static TextView avatar(Context context, String name, int sizeDp) {
        TextView view = bold(context, initial(name), sizeDp * 0.4f, 0xFF0E1116);
        view.setGravity(Gravity.CENTER);
        int size = dp(context, sizeDp);
        view.setLayoutParams(new LinearLayout.LayoutParams(size, size));
        view.setBackground(round(colorFor(name), size / 2f));
        return view;
    }

    private static final android.util.LruCache<String, Bitmap> IMAGE_CACHE =
            new android.util.LruCache<String, Bitmap>(16 * 1024) {
                @Override
                protected int sizeOf(String key, Bitmap bitmap) {
                    return Math.max(1, bitmap.getByteCount() / 1024);
                }
            };
    private static final ExecutorService IMAGE_POOL = Executors.newFixedThreadPool(4);

    /** A round avatar: the uploaded picture when there is one, initials otherwise. */
    static View avatarView(Context context, Session session, String name, String url, int sizeDp) {
        int size = dp(context, sizeDp);
        if (url == null || url.length() == 0) {
            return avatar(context, name, sizeDp);
        }
        FrameLayout holder = new FrameLayout(context);
        int color = colorFor(name);
        holder.setBackground(round(color, size / 2f));
        holder.setLayoutParams(new LinearLayout.LayoutParams(size, size));

        ImageView image = new ImageView(context);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setClipToOutline(true);
        image.setBackground(round(color, size / 2f));
        image.setLayoutParams(new FrameLayout.LayoutParams(size, size));
        holder.addView(image);
        loadImage(image, absolute(session, url));
        return holder;
    }

    /**
     * Space pictures use the same rounded square as the web client. A space is
     * not a person, so it never gets the circular person avatar treatment.
     */
    static View spaceAvatarView(Context context, Session session, String name, String url, int sizeDp) {
        int size = dp(context, sizeDp);
        float radius = size * 0.28f;
        if (url == null || url.length() == 0) {
            TextView view = bold(context, initial(name), sizeDp * 0.4f, 0xFF0E1116);
            view.setGravity(Gravity.CENTER);
            view.setLayoutParams(new LinearLayout.LayoutParams(size, size));
            view.setBackground(round(colorFor(name), radius));
            return view;
        }
        FrameLayout holder = new FrameLayout(context);
        int color = colorFor(name);
        holder.setBackground(round(color, radius));
        holder.setLayoutParams(new LinearLayout.LayoutParams(size, size));

        ImageView image = new ImageView(context);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setClipToOutline(true);
        image.setBackground(round(color, radius));
        image.setLayoutParams(new FrameLayout.LayoutParams(size, size));
        holder.addView(image);
        loadImage(image, absolute(session, url));
        return holder;
    }

    /** Full-size view of a space picture; aspect ratio kept, tap to close. */
    static void showPicture(final MainActivity a, String name, final String url) {
        if (url == null || url.length() == 0) return;
        final Dialog dialog = new Dialog(a);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout card = col(a);
        card.setBackground(round(PANEL, dp(a, 20)));
        pad(card, a, 14, 14, 14, 14);

        TextView title = bold(a, cleanName(name, "Space"), 14f, TEXT);
        title.setGravity(Gravity.CENTER);
        card.addView(title);

        ImageView image = new ImageView(a);
        image.setAdjustViewBounds(true);
        image.setScaleType(ImageView.ScaleType.FIT_CENTER);
        image.setBackground(round(PANEL, dp(a, 16)));
        LinearLayout.LayoutParams imageParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(a, 380));
        imageParams.topMargin = dp(a, 10);
        imageParams.bottomMargin = dp(a, 8);
        card.addView(image, imageParams);
        loadImage(image, absolute(a.session, url));

        TextView close = text(a, "Tap image or Close", 11.5f, MUTED);
        close.setGravity(Gravity.CENTER);
        close.setPadding(0, dp(a, 6), 0, dp(a, 6));
        card.addView(close);

        LinearLayout actions = row(a);
        actions.setGravity(Gravity.CENTER);
        TextView save = button(a, "Save / Download", FIELD, TEXT);
        save.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                MediaHelper.downloadUrl(a, mediaHref(a.session, url),
                        cleanName(name, "image") + ".jpg", null);
            }
        });
        actions.addView(save);
        TextView dismiss = button(a, "Close", ACCENT, ON_ACCENT);
        LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dp.leftMargin = dp(a, 8);
        dismiss.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { dialog.dismiss(); }
        });
        actions.addView(dismiss, dp);
        card.addView(actions);

        card.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { dialog.dismiss(); }
        });

        dialog.setContentView(card);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dialog.show();
    }

    static String absolute(Session session, String url) {
        if (url == null) return "";
        if (url.startsWith("http://") || url.startsWith("https://")) return url;
        String base = session == null ? "" : Session.normalizeBase(session.baseUrl);
        if (base.length() == 0) return url;
        return base + (url.startsWith("/") ? url : "/" + url);
    }

    /** Appends ?t=accessToken to private Space/DM R2 file URLs just like web mediaHref(). */
    static String mediaHref(Session session, String url) {
        String abs = absolute(session, url);
        if (session == null || abs.length() == 0) return abs;
        if (!abs.contains("/api/files/") && !abs.contains("/api/dm-files/")) return abs;
        String token = session.accessToken;
        if (token == null || token.length() == 0) return abs;
        try {
            return abs + (abs.indexOf('?') >= 0 ? "&t=" : "?t=")
                    + java.net.URLEncoder.encode(token, "UTF-8");
        } catch (Exception ignored) {
            return abs;
        }
    }

    static void loadImage(final ImageView view, final String url) {
        loadImage(view, url, url);
    }

    /** Small memory-bounded picture loader with downsampling and stable cache key. */
    static void loadImage(final ImageView view, final String cacheKeyRaw, final String url) {
        if (url == null || url.length() == 0) return;
        final String cacheKey = cacheKeyRaw == null || cacheKeyRaw.length() == 0 ? url : cacheKeyRaw;
        Bitmap cached = IMAGE_CACHE.get(cacheKey);
        if (cached != null && !cached.isRecycled()) {
            view.setImageBitmap(cached);
            return;
        }
        view.setTag(cacheKey);
        IMAGE_POOL.execute(new Runnable() {
            public void run() {
                HttpURLConnection conn = null;
                InputStream in = null;
                try {
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(20000);
                    in = conn.getInputStream();
                    java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int n;
                    int total = 0;
                    while ((n = in.read(chunk)) != -1) {
                        total += n;
                        if (total > 8 * 1024 * 1024) return;
                        buf.write(chunk, 0, n);
                    }
                    byte[] raw = buf.toByteArray();
                    // Animated GIFs (GIPHY previews and sent GIFs) keep their
                    // frames on Android 9+; older devices still get frame one.
                    if (isGif(raw) && Build.VERSION.SDK_INT >= 28) {
                        final Drawable animated = decodeAnimatedGif(raw);
                        if (animated != null) {
                            view.post(new Runnable() {
                                public void run() {
                                    if (!cacheKey.equals(view.getTag())) return;
                                    view.setImageDrawable(animated);
                                    if (animated instanceof android.graphics.drawable.AnimatedImageDrawable) {
                                        ((android.graphics.drawable.AnimatedImageDrawable) animated).start();
                                    }
                                }
                            });
                            return;
                        }
                    }
                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
                    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return;
                    int sample = 1;
                    while (bounds.outWidth / (sample * 2) >= 720 && bounds.outHeight / (sample * 2) >= 720) {
                        sample *= 2;
                    }
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inSampleSize = sample;
                    final Bitmap bitmap = BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
                    if (bitmap == null) return;
                    IMAGE_CACHE.put(cacheKey, bitmap);
                    view.post(new Runnable() {
                        public void run() {
                            if (cacheKey.equals(view.getTag())) view.setImageBitmap(bitmap);
                        }
                    });
                } catch (Exception ignored) {
                    /* keep placeholder */
                } finally {
                    try { if (in != null) in.close(); } catch (Exception ignored) { }
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    private static boolean isGif(byte[] raw) {
        return raw != null && raw.length > 5
                && raw[0] == 'G' && raw[1] == 'I' && raw[2] == 'F';
    }

    /** API 28+ animated GIF decode; returns null so callers fall back to a still frame. */
    private static Drawable decodeAnimatedGif(byte[] raw) {
        try {
            android.graphics.ImageDecoder.Source source =
                    android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(raw));
            return android.graphics.ImageDecoder.decodeDrawable(source,
                    new android.graphics.ImageDecoder.OnHeaderDecodedListener() {
                        public void onHeaderDecoded(android.graphics.ImageDecoder decoder,
                                                    android.graphics.ImageDecoder.ImageInfo info,
                                                    android.graphics.ImageDecoder.Source src) {
                            int w = info.getSize().getWidth();
                            int h = info.getSize().getHeight();
                            int sample = 1;
                            while (w / (sample * 2) >= 720 && h / (sample * 2) >= 720) sample *= 2;
                            decoder.setTargetSampleSize(sample);
                        }
                    });
        } catch (Throwable ignored) {
            return null;
        }
    }

    static LinearLayout card(Context context) {
        LinearLayout box = col(context);
        box.setBackground(round(PANEL, dp(context, 14)));
        pad(box, context, 14, 14, 14, 14);
        return box;
    }

    static TextView section(Context context, String label) {
        TextView title = bold(context, label, 11.5f, MUTED);
        title.setPadding(0, dp(context, 20), 0, dp(context, 6));
        return title;
    }

    static String initial(String name) {
        String value = name == null ? "" : name.trim();
        return value.length() == 0 ? "?" : value.substring(0, 1).toUpperCase(Locale.US);
    }

    static int colorFor(String seed) {
        int hash = 0;
        if (seed != null) {
            for (int i = 0; i < seed.length(); i += 1) hash = hash * 31 + seed.charAt(i);
        }
        return PALETTE[Math.abs(hash) % PALETTE.length];
    }

    static String nameOf(org.json.JSONObject object) {
        if (object == null) return "Someone";
        String display = object.optString("displayName", "");
        if (!badName(display)) return display;
        String username = object.optString("username", "");
        if (!badName(username)) return username;
        String name = object.optString("name", "");
        if (!badName(name)) return name;
        return "Someone";
    }

    /** Rejects the legacy/placeholder values that used to leak into labels. */
    static boolean badName(String value) {
        if (value == null) return true;
        String clean = value.trim();
        if (clean.length() == 0) return true;
        String lower = clean.toLowerCase(Locale.US);
        if ("null".equals(lower) || "undefined".equals(lower)) return true;
        if (lower.startsWith("null_") || lower.startsWith("undefined_")) return true;
        if (clean.indexOf('@') > 0) return true;
        return false;
    }

    static String cleanName(String value, String fallback) {
        if (badName(value)) return fallback == null ? "" : fallback;
        return value.trim();
    }

    static void pad(View view, Context context, int left, int top, int right, int bottom) {
        view.setPadding(dp(context, left), dp(context, top), dp(context, right), dp(context, bottom));
    }

    static String clock(long millis) {
        if (millis <= 0) return "";
        Date date = new Date(millis);
        Calendar now = Calendar.getInstance();
        Calendar then = Calendar.getInstance();
        now.setTimeInMillis(System.currentTimeMillis());
        then.setTimeInMillis(millis);
        boolean today = now.get(Calendar.YEAR) == then.get(Calendar.YEAR)
                && now.get(Calendar.DAY_OF_YEAR) == then.get(Calendar.DAY_OF_YEAR);
        SimpleDateFormat format = new SimpleDateFormat(today ? "HH:mm" : "d MMM HH:mm", Locale.getDefault());
        return format.format(date);
    }
}
