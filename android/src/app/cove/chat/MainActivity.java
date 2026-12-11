package app.cove.chat;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/** The single activity: auth gate, tab shell and detail screens. */
public class MainActivity extends Activity {

    /** A screen that polls; the shell stops it before showing the next one. */
    interface Screen {
        void stop();
    }

    /** Optional lifecycle hooks so backgrounded screens do not drain battery or presence. */
    interface Pausable extends Screen {
        void pause();
        void resume();
    }

    /** Result of the gallery picker used for pictures. */
    interface ImagePick {
        void picked(String type, byte[] bytes);
    }

    interface FilePick {
        void picked(String name, String type, byte[] bytes);
    }

    private static final int REQ_PICK_IMAGE = 6104;
    private static final int REQ_PICK_FILE = 6105;
    private ImagePick imagePick;
    private FilePick filePick;
    boolean addingAccount = false;

    Session session;
    Api api;

    private LinearLayout root;
    private FrameLayout content;
    private LinearLayout tabBar;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, TextView> tabs = new LinkedHashMap<String, TextView>();
    private final Map<String, Integer> tabBadges = new HashMap<String, Integer>();
    private final Map<Integer, String> dmDrafts = new HashMap<Integer, String>();

    private Screen current;
    String tab = "chats";
    private boolean detail = false;
    private String pendingInviteSlug = "";
    private boolean usernamePrompted = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        session = Session.load(this);
        Ui.applyAppearance(session.theme, session.accent, session.layout, this);
        api = new Api(this, session);
        api.onAuthLost = authLost;

        Ui.applyWindowBars(this);

        root = Ui.col(this);
        root.setBackgroundColor(Ui.BG);

        content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        tabBar = Ui.row(this);
        tabBar.setBackgroundColor(Ui.PANEL);
        tabBar.setMinimumHeight(Ui.dp(this, 56));
        root.addView(tabBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        setContentView(root);
        handleDeepLink(getIntent());

        if (session.signedIn()) {
            if (pendingInviteSlug.length() > 0) {
                showShell("spaces");
                promptJoinBySlug(pendingInviteSlug);
                pendingInviteSlug = "";
            } else {
                JSONObject last = Session.lastLocation(this);
                String kind = last.optString("kind", "");
                if ("space".equals(kind)) {
                    openSpace(last.optString("id", ""), last.optString("name", "Space"));
                } else if ("dm".equals(kind)) {
                    int id = last.optInt("id", 0);
                    if (id > 0) openDm(id, last.optString("name", "Chat"));
                    else showShell("chats");
                } else if ("friends".equals(kind)) {
                    showShell("friends");
                } else {
                    showShell("chats");
                }
            }
        } else {
            showAuth();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLink(intent);
        if (session != null && session.signedIn() && pendingInviteSlug.length() > 0) {
            promptJoinBySlug(pendingInviteSlug);
            pendingInviteSlug = "";
        }
    }

    private void handleDeepLink(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        String path = intent.getData().getPath();
        if (path != null && path.startsWith("/s/")) {
            String slug = path.substring(3).replaceAll("^/+|/+$", "");
            int q = slug.indexOf('?');
            if (q >= 0) slug = slug.substring(0, q);
            if (slug.length() > 0) pendingInviteSlug = slug;
        }
    }

    void promptJoinBySlug(final String slug) {
        if (slug == null || slug.length() == 0) return;
        final android.widget.EditText nameInput = Ui.input(this, "Your name in this space");
        nameInput.setSingleLine(true);
        if (session != null && session.accountDisplay.length() >= 2) {
            nameInput.setText(session.accountDisplay);
        }
        new android.app.AlertDialog.Builder(this)
                .setTitle("Join space: " + slug)
                .setView(nameInput)
                .setPositiveButton("Join", new android.content.DialogInterface.OnClickListener() {
                    public void onClick(android.content.DialogInterface d, int w) {
                        String nm = nameInput.getText().toString().trim();
                        JSONObject p = new JSONObject();
                        try {
                            p.put("space", slug);
                            if (nm.length() > 0) p.put("name", nm);
                        } catch (Exception ignored) { }
                        api.exec("POST", "/api/join", p, null, new Api.Done() {
                            public void ok(JSONObject res) {
                                JSONObject sp = res.optJSONObject("space");
                                openSpace(sp == null ? slug : sp.optString("id", slug),
                                        sp == null ? "Space" : sp.optString("name", "Space"));
                            }
                            public void fail(String m, int s) { toast(m); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    String dmDraft(int convId) {
        String v = dmDrafts.get(convId);
        return v == null ? "" : v;
    }

    void setDmDraft(int convId, String text) {
        if (convId <= 0) return;
        if (text == null || text.trim().length() == 0) dmDrafts.remove(convId);
        else dmDrafts.put(convId, text);
    }

    void maybePromptUsername(JSONObject profile) {
        if (usernamePrompted || profile == null || !session.signedIn()) return;
        if (profile.optBoolean("hasUsername", true)) return;
        usernamePrompted = true;
        final android.widget.EditText input = Ui.input(this, "lowercase, 3-20, letters/numbers/_");
        input.setSingleLine(true);
        new android.app.AlertDialog.Builder(this)
                .setTitle("Pick your @username")
                .setMessage("Choose a global username so friends can find you on Cove.")
                .setView(input)
                .setPositiveButton("Save", new android.content.DialogInterface.OnClickListener() {
                    public void onClick(android.content.DialogInterface d, int w) {
                        String u = input.getText().toString().trim().toLowerCase();
                        if (!u.matches("^[a-z0-9_]{3,20}$")) {
                            toast("Use 3-20 lowercase letters, numbers, or _.");
                            return;
                        }
                        JSONObject p = new JSONObject();
                        try { p.put("username", u); } catch (Exception ignored) { }
                        api.exec("PATCH", "/api/me/profile", p, null, new Api.Done() {
                            public void ok(JSONObject body) { toast("Username saved."); }
                            public void fail(String m, int s) { toast(m); }
                        });
                    }
                })
                .setNegativeButton("Later", null)
                .show();
    }

    Handler handler() {
        return handler;
    }

    void setScreen(Screen screen) {
        if (current != null && current != screen) current.stop();
        current = screen;
    }

    /* ------------------------------------------------------------- screens */

    void showAuth() {
        addingAccount = false;
        if (current != null) current.stop();
        current = null;
        tabBar.setVisibility(View.GONE);
        content.removeAllViews();
        content.addView(new AuthScreen(this, false).build(), new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** Opens the normal login screen while keeping the current account signed in. */
    void addAccount() {
        if (session.remember) session.rememberAccount(this);
        addingAccount = true;
        if (current != null) current.stop();
        current = null;
        tabBar.setVisibility(View.GONE);
        content.removeAllViews();
        content.addView(new AuthScreen(this, true).build(), new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    void cancelAddAccount() {
        addingAccount = false;
        if (session.signedIn()) showShell(tab);
        else showAuth();
    }

    boolean switchAccount(String uid) {
        if (!session.switchTo(this, uid)) return false;
        api = new Api(this, session);
        api.onAuthLost = authLost;
        addingAccount = false;
        showShell("chats");
        return true;
    }

    private final Runnable authLost = new Runnable() {
        public void run() {
            toast("Your session expired. Sign in again.");
            forceSignOut();
        }
    };

    void enterApp() {
        addingAccount = false;
        usernamePrompted = false;
        if (pendingInviteSlug.length() > 0) {
            String slug = pendingInviteSlug;
            pendingInviteSlug = "";
            showShell("spaces");
            promptJoinBySlug(slug);
            return;
        }
        showShell("chats");
    }

    private boolean spaceImageOnly;

    void pickImage(ImagePick callback) {
        pickImage(callback, false);
    }

    /** Space pictures only accept the three formats the Worker stores. */
    void pickSpaceImage(ImagePick callback) {
        pickImage(callback, true);
    }

    private void pickImage(ImagePick callback, boolean spacePicture) {
        imagePick = callback;
        spaceImageOnly = spacePicture;
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("image/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            startActivityForResult(Intent.createChooser(intent, "Choose a picture"), REQ_PICK_IMAGE);
        } catch (Exception error) {
            imagePick = null;
            toast("No gallery app is available.");
        }
    }

    /** Applies a newly saved theme, accent, or compact layout across the whole app immediately. */
    void applyAppearanceNow(String theme, String layout) {
        applyAppearanceNow(theme, session.accent, layout);
    }

    void applyAppearanceNow(String theme, String accent, String layout) {
        session.theme = theme == null || theme.length() == 0 ? "dark" : theme;
        session.accent = Ui.normalizeAccent(accent);
        session.layout = layout == null || layout.length() == 0 ? "comfortable" : layout;
        session.save(this);
        Ui.applyAppearance(session.theme, session.accent, session.layout, this);
        Ui.applyWindowBars(this);
        if (root != null) root.setBackgroundColor(Ui.BG);
        if (tabBar != null) {
            tabBar.setBackgroundColor(Ui.PANEL);
            tabBar.removeAllViews();
            buildTabs();
        }
        if (session.signedIn() && !detail) selectTab(tab);
    }

    /** Opens a general file picker supporting multiple chat attachments (up to 25 MB). */
    void pickAttachment(FilePick callback) {
        filePick = callback;
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            startActivityForResult(Intent.createChooser(intent, "Attach files"), REQ_PICK_FILE);
        } catch (Exception error) {
            filePick = null;
            toast("No file picker is available.");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_FILE) {
            FilePick cb = filePick;
            filePick = null;
            if (resultCode != RESULT_OK || data == null || cb == null) return;
            java.util.List<Uri> uris = new java.util.ArrayList<Uri>();
            if (data.getClipData() != null) {
                android.content.ClipData clip = data.getClipData();
                for (int i = 0; i < clip.getItemCount(); i += 1) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            for (final Uri uri : uris) {
                readAttachmentUri(uri, cb);
            }
            return;
        }
        if (requestCode != REQ_PICK_IMAGE) return;
        ImagePick callback = imagePick;
        imagePick = null;
        boolean spacePicture = spaceImageOnly;
        spaceImageOnly = false;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || callback == null) return;
        final Uri uri = data.getData();
        String detectedType = getContentResolver().getType(uri);
        if ("image/jpg".equals(detectedType)) detectedType = "image/jpeg";
        if (spacePicture && detectedType != null
                && !("image/png".equals(detectedType) || "image/jpeg".equals(detectedType) || "image/webp".equals(detectedType))) {
            toast("Space pictures must be PNG, JPG or WebP.");
            return;
        }
        final boolean isSpace = spacePicture;
        final ImagePick done = callback;
        api.background(new Runnable() {
            public void run() {
                InputStream in = null;
                try {
                    in = getContentResolver().openInputStream(uri);
                    if (in == null) throw new Exception("no stream");
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int read;
                    int total = 0;
                    while ((read = in.read(chunk)) != -1) {
                        total += read;
                        if (total > 16 * 1024 * 1024) {
                            api.post(new Runnable() {
                                public void run() { toast("That picture is over 16 MB. Pick a smaller one."); }
                            });
                            return;
                        }
                        out.write(chunk, 0, read);
                    }
                    byte[] raw = out.toByteArray();
                    final byte[] shrunk = isSpace ? squareImage(raw) : shrinkImage(raw);
                    api.post(new Runnable() {
                        public void run() {
                            if (shrunk.length == 0) toast("Couldn't prepare that picture. Try another one.");
                            else done.picked("image/jpeg", shrunk);
                        }
                    });
                } catch (Exception error) {
                    api.post(new Runnable() {
                        public void run() { toast("Couldn't read that picture."); }
                    });
                } finally {
                    if (in != null) {
                        try { in.close(); } catch (Exception ignored) { }
                    }
                }
            }
        });
    }

    private void readAttachmentUri(final Uri uri, final FilePick cb) {
        final String mimeRaw = getContentResolver().getType(uri);
        final String mime = mimeRaw == null || mimeRaw.length() == 0 ? "application/octet-stream" : mimeRaw;
        final String name = resolveFileName(uri, mime);
        api.background(new Runnable() {
            public void run() {
                InputStream in = null;
                try {
                    in = getContentResolver().openInputStream(uri);
                    if (in == null) throw new Exception("no stream");
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int read;
                    int total = 0;
                    while ((read = in.read(chunk)) != -1) {
                        total += read;
                        if (total > 25 * 1024 * 1024) {
                            api.post(new Runnable() {
                                public void run() { toast(name + " exceeds 25 MB."); }
                            });
                            return;
                        }
                        out.write(chunk, 0, read);
                    }
                    final byte[] raw = out.toByteArray();
                    api.post(new Runnable() {
                        public void run() { cb.picked(name, mime, raw); }
                    });
                } catch (Exception error) {
                    api.post(new Runnable() {
                        public void run() { toast("Couldn't read " + name + "."); }
                    });
                } finally {
                    if (in != null) try { in.close(); } catch (Exception ignored) { }
                }
            }
        });
    }

    private String resolveFileName(Uri uri, String mime) {
        android.database.Cursor c = null;
        try {
            c = getContentResolver().query(uri, null, null, null, null);
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String n = c.getString(idx);
                    if (n != null && n.trim().length() > 0) return n.trim();
                }
            }
        } catch (Exception ignored) { }
        finally {
            if (c != null) try { c.close(); } catch (Exception ignored) { }
        }
        if (mime != null && mime.startsWith("image/")) return "image." + mime.substring(6).replace("jpeg", "jpg");
        if (mime != null && mime.startsWith("video/")) return "video." + mime.substring(6);
        return "attachment";
    }

    /** Center-crops to the same 512px square the desktop client uploads. */
    private byte[] squareImage(byte[] raw) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return new byte[0];

        int sample = 1;
        while (bounds.outWidth / (sample * 2) >= 1024
                && bounds.outHeight / (sample * 2) >= 1024) {
            sample *= 2;
        }
        BitmapFactory.Options decode = new BitmapFactory.Options();
        decode.inSampleSize = sample;
        Bitmap bitmap = BitmapFactory.decodeByteArray(raw, 0, raw.length, decode);
        if (bitmap == null) return new byte[0];

        int side = Math.min(bitmap.getWidth(), bitmap.getHeight());
        int left = Math.max(0, (bitmap.getWidth() - side) / 2);
        int top = Math.max(0, (bitmap.getHeight() - side) / 2);
        Bitmap square = Bitmap.createBitmap(bitmap, left, top, side, side);
        if (square != bitmap) bitmap.recycle();
        Bitmap output = Bitmap.createScaledBitmap(square, 512, 512, true);
        if (output != square) square.recycle();

        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        output.compress(Bitmap.CompressFormat.JPEG, 88, jpeg);
        output.recycle();
        return jpeg.toByteArray();
    }

    /**
     * Phone galleries commonly return 8-12MB originals. Downsample before the
     * upload so the same picture that works on the web also works here.
     */
    private byte[] shrinkImage(byte[] raw) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return new byte[0];

        int sample = 1;
        while (bounds.outWidth / (sample * 2) >= 1024
                && bounds.outHeight / (sample * 2) >= 1024) {
            sample *= 2;
        }
        BitmapFactory.Options decode = new BitmapFactory.Options();
        decode.inSampleSize = sample;
        Bitmap bitmap = BitmapFactory.decodeByteArray(raw, 0, raw.length, decode);
        if (bitmap == null) return new byte[0];

        int width = bitmap.getWidth();
        int height = bitmap.getHeight();
        float scale = Math.min(1f, 1024f / Math.max(width, height));
        if (scale < 1f) {
            Bitmap scaled = Bitmap.createScaledBitmap(bitmap,
                    Math.max(1, Math.round(width * scale)),
                    Math.max(1, Math.round(height * scale)), true);
            if (scaled != bitmap) bitmap.recycle();
            bitmap = scaled;
        }

        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 86, jpeg);
        bitmap.recycle();
        return jpeg.toByteArray();
    }

    void showShell(String which) {
        tabBar.setVisibility(View.VISIBLE);
        if (tabs.isEmpty()) buildTabs();
        selectTab(which);
    }

    void selectTab(String which) {
        tab = which;
        detail = false;
        Session.rememberLocation(this, which, "", "");
        if (current != null) {
            current.stop();
            current = null;
        }
        View view;
        if ("friends".equals(which)) view = new FriendsScreen(this).build();
        else if ("spaces".equals(which)) view = new SpacesScreen(this).build();
        else if ("me".equals(which)) view = new MeScreen(this).build();
        else view = new ChatsScreen(this).build();

        content.removeAllViews();
        content.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        paintTabs();
    }

    void openDm(int conversationId, String title) {
        openDmAt(conversationId, title, 0L);
    }

    void openDmAt(int conversationId, String title, long jumpMessageId) {
        Session.rememberLocation(this, "dm", String.valueOf(conversationId), title);
        detail = true;
        if (current != null) current.stop();
        DmScreen screen = new DmScreen(this, conversationId, title, jumpMessageId);
        current = screen;
        content.removeAllViews();
        content.addView(screen.build(), new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    void openSpace(String slug, String title) {
        openSpaceAt(slug, title, 0L, 0L);
    }

    void openSpaceAt(String slug, String title, long tempConvId, long jumpMessageId) {
        Session.rememberLocation(this, "space", slug, title);
        detail = true;
        if (current != null) current.stop();
        SpaceScreen screen = new SpaceScreen(this, slug, title, tempConvId, jumpMessageId);
        current = screen;
        content.removeAllViews();
        content.addView(screen.build(), new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /* --------------------------------------------------------------- tabs */

    void setTabBadge(String key, int count) {
        if (key == null) return;
        tabBadges.put(key, Math.max(0, count));
        paintTabs();
    }

    private void buildTabs() {
        tabs.clear();
        String[][] items = {
                {"chats", "Home"},
                {"spaces", "Spaces"},
                {"friends", "Friends"},
                {"me", "You"},
        };
        for (int i = 0; i < items.length; i += 1) {
            final String[] item = items[i];
            final int pos = i + 1;
            final TextView cell = Ui.text(this, item[1], 12.5f, Ui.MUTED);
            cell.setGravity(Gravity.CENTER);
            cell.setClickable(true);
            cell.setFocusable(true);
            cell.setMinimumHeight(Ui.dp(this, 48));
            cell.setMaxLines(2);
            cell.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
            cell.setTag(item[1] + "|tab " + pos + " of " + items.length);
            cell.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    selectTab(item[0]);
                }
            });
            tabBar.addView(cell, new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            tabs.put(item[0], cell);
        }
    }

    private void paintTabs() {
        for (Map.Entry<String, TextView> entry : tabs.entrySet()) {
            String key = entry.getKey();
            boolean active = key.equals(tab);
            TextView tv = entry.getValue();
            Object tag = tv.getTag();
            String rawTag = tag instanceof String ? (String) tag : tv.getText().toString();
            String[] parts = rawTag.split("\\|", 2);
            String title = parts[0];
            String posDesc = parts.length > 1 ? parts[1] : "";
            Integer b = tabBadges.get(key);
            int badgeCount = b == null ? 0 : b;
            tv.setText(badgeCount > 0 ? title + " (" + (badgeCount > 99 ? "99+" : badgeCount) + ")" : title);
            tv.setTextColor(active ? Ui.ACCENT : Ui.MUTED);
            tv.setSelected(active);
            tv.setContentDescription((active ? "Selected, " : "") + title + " " + posDesc
                    + (badgeCount > 0 ? ", " + badgeCount + " notifications" : ""));
            tv.getPaint().setFakeBoldText(active);
            tv.invalidate();
        }
    }

    /* -------------------------------------------------------------- misc */

    void toast(String message) {
        if (message != null && message.length() > 0) {
            Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
        }
    }

    private final Runnable guestHeartbeatTick = new Runnable() {
        public void run() {
            if (!session.isGuest()) return;
            new Thread(new Runnable() {
                public void run() {
                    try { api.guestHeartbeat(); } catch (Exception ignored) {}
                }
            }).start();
            handler.postDelayed(this, 30000);
        }
    };

    void onGuestSignedIn() {
        handler.removeCallbacks(guestHeartbeatTick);
        handler.postDelayed(guestHeartbeatTick, 30000);
        openSpace(session.guestSpaceId, session.guestSpaceName);
    }

    void forceSignOut() {
        handler.removeCallbacks(guestHeartbeatTick);
        if (session.isGuest()) {
            new Thread(new Runnable() {
                public void run() {
                    try { api.guestLogout(); } catch (Exception ignored) {}
                }
            }).start();
            session.clearGuestSession();
            showAuth();
            return;
        }
        api.presenceOffline();
        api.logout();
        showAuth();
    }

    /* --------------------------------------------------------- presence */

    /** One heartbeat a minute while the app is in the foreground. */
    private final Runnable presenceTick = new Runnable() {
        public void run() {
            if (!session.signedIn()) return;
            api.exec("POST", "/api/presence", new JSONObject(), null, null);
            handler.postDelayed(this, 50000);
        }
    };

    @Override
    protected void onResume() {
        super.onResume();
        if (session.signedIn()) {
            handler.removeCallbacks(presenceTick);
            handler.post(presenceTick);
        }
        if (current instanceof Pausable) ((Pausable) current).resume();
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(presenceTick);
        if (current instanceof Pausable) ((Pausable) current).pause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(presenceTick);
        if (current != null) {
            current.stop();
            current = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (addingAccount) {
            cancelAddAccount();
            return;
        }
        if (detail) {
            showShell(tab);
            return;
        }
        super.onBackPressed();
    }
}
