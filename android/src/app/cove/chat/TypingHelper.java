package app.cove.chat;

import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.widget.EditText;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Coordinates debounced outgoing typing signals and live incoming typist display
 * across Spaces, Temporary Conversations, and Direct Messages.
 */
final class TypingHelper {

    private static final long SEND_THROTTLE_MS = 2800L;
    private static final long IDLE_CLEAR_MS = 4000L;
    private static final long TICK_MS = 1500L;

    private static final class Entry {
        final String name;
        final long expiresAt;
        Entry(String name, long expiresAt) {
            this.name = name;
            this.expiresAt = expiresAt;
        }
    }

    private final MainActivity a;
    private final TextView bar;
    private final Map<String, Entry> typists = new LinkedHashMap<String, Entry>();

    private String targetType = "";
    private String targetId = "";
    private String spaceSlug = "";
    private boolean hasOutgoing = false;
    private long lastSentAt = 0L;
    private boolean stopped = false;

    private final Runnable idleClear = new Runnable() {
        public void run() {
            clearOutgoing();
        }
    };

    private final Runnable tick = new Runnable() {
        public void run() {
            if (stopped) return;
            render();
            a.handler().postDelayed(this, TICK_MS);
        }
    };

    TypingHelper(MainActivity activity) {
        this.a = activity;
        this.bar = Ui.text(activity, "", 12f, Ui.ACCENT);
        this.bar.setBackgroundColor(Ui.PANEL);
        Ui.pad(this.bar, activity, 14, 4, 14, 4);
        this.bar.setVisibility(View.GONE);
        a.handler().postDelayed(tick, TICK_MS);
    }

    View view() {
        return bar;
    }

    void setTarget(String type, String id, String space) {
        String nextType = type == null ? "" : type;
        String nextId = id == null ? "" : id;
        String nextSpace = space == null ? "" : space;
        if (!nextType.equals(targetType) || !nextId.equals(targetId)) {
            clearOutgoing();
            typists.clear();
            targetType = nextType;
            targetId = nextId;
            spaceSlug = nextSpace;
            render();
        }
    }

    void attachComposer(EditText composer) {
        if (composer == null) return;
        composer.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(Editable s) {
                onInput(s == null ? "" : s.toString());
            }
        });
    }

    void onInput(String text) {
        if (stopped || targetType.length() == 0 || targetId.length() == 0) return;
        boolean nonEmpty = text != null && text.trim().length() > 0;
        if (!nonEmpty) {
            clearOutgoing();
            return;
        }
        long now = System.currentTimeMillis();
        if (!hasOutgoing || now - lastSentAt >= SEND_THROTTLE_MS) {
            hasOutgoing = true;
            lastSentAt = now;
            sendSignal(targetType, targetId, spaceSlug, true);
        }
        a.handler().removeCallbacks(idleClear);
        a.handler().postDelayed(idleClear, IDLE_CLEAR_MS);
    }

    void clearOutgoing() {
        a.handler().removeCallbacks(idleClear);
        if (!hasOutgoing) return;
        hasOutgoing = false;
        lastSentAt = 0L;
        if (targetType.length() > 0 && targetId.length() > 0) {
            sendSignal(targetType, targetId, spaceSlug, false);
        }
    }

    void applySnapshot(JSONArray list) {
        if (stopped) return;
        typists.clear();
        if (list != null) {
            long fallbackExp = System.currentTimeMillis() + 5500L;
            for (int i = 0; i < list.length(); i += 1) {
                JSONObject row = list.optJSONObject(i);
                if (row == null) continue;
                String acct = row.optString("accountId", "");
                if (acct.length() == 0) continue;
                String name = Ui.cleanName(row.optString("name", ""), "Someone");
                long exp = row.optLong("expiresAt", fallbackExp);
                typists.put(acct, new Entry(name, exp));
            }
        }
        render();
    }

    void render() {
        if (stopped) return;
        long now = System.currentTimeMillis();
        String me = a.session.userId == null ? "" : a.session.userId;
        List<String> active = new ArrayList<String>();
        Iterator<Map.Entry<String, Entry>> it = typists.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Entry> e = it.next();
            if (e.getValue().expiresAt <= now) {
                it.remove();
                continue;
            }
            if (!e.getKey().equals(me)) {
                active.add(e.getValue().name);
            }
        }
        if (active.isEmpty()) {
            bar.setVisibility(View.GONE);
            bar.setText("");
            return;
        }
        String label;
        if (active.size() == 1) label = active.get(0) + " is typing…";
        else if (active.size() == 2) label = active.get(0) + " and " + active.get(1) + " are typing…";
        else if (active.size() == 3) label = active.get(0) + ", " + active.get(1) + ", and " + active.get(2) + " are typing…";
        else label = active.get(0) + ", " + active.get(1) + ", and " + (active.size() - 2) + " others are typing…";
        bar.setText("••• " + label);
        bar.setContentDescription(label);
        bar.setVisibility(View.VISIBLE);
    }

    void stop() {
        stopped = true;
        clearOutgoing();
        a.handler().removeCallbacks(tick);
    }

    private void sendSignal(String type, String id, String space, boolean typing) {
        JSONObject body = new JSONObject();
        try {
            body.put("targetType", type);
            body.put("targetId", id);
            if (space != null && space.length() > 0) body.put("space", space);
            body.put("typing", typing);
        } catch (Exception ignored) { }
        a.api.exec("POST", "/api/typing", body, space != null && space.length() > 0 ? space : null, new Api.Done() {
            public void ok(JSONObject b) { }
            public void fail(String m, int s) { }
        });
    }
}
