package app.cove.chat;

import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A message thread that inflates only a window of the conversation and pages
 * older history in as the reader scrolls towards the top.
 *
 * Messages live in one list ordered by ascending id; the painted window is a
 * pair of indexes into it. Opening a long thread costs the same as opening a
 * short one: at most WINDOW bubbles, then REVEAL more per scroll, never more
 * than MAX at once. Scrolling up either reveals bubbles already loaded or asks
 * the server for the page just above the oldest id held. Both cases restore
 * the scroll position so the bubble being read does not jump.
 */
final class ThreadPager {

    interface Renderer {
        View view(JSONObject message);
    }

    interface OlderLoader {
        void load(long beforeId, Reply reply);
    }

    interface Reply {
        void done(JSONArray older, boolean hasMore);
        void failed();
    }

    /** Bubbles painted when a thread opens or is trimmed at the bottom. */
    private static final int WINDOW = 60;
    /** Bubbles revealed per scroll step. */
    private static final int REVEAL = 40;
    /** Hard ceiling on inflated bubbles, however far a reader scrolls. */
    private static final int MAX = 180;
    /** Distance from an edge that starts paging, in dp. */
    private static final int TRIGGER_DP = 48;
    /** Ignore scroll callbacks while an anchor correction is settling. */
    private static final long QUIET_MS = 250;

    private final MainActivity a;
    private final ScrollView scroll;
    private final LinearLayout thread;
    private final TextView header;
    private final List<JSONObject> messages = new ArrayList<JSONObject>();
    private final Map<String, View> pending = new LinkedHashMap<String, View>();

    private Renderer renderer;
    private OlderLoader loader;
    private String emptyText = "No messages yet.";
    private int windowStart = 0;
    private int windowEnd = 0;
    private boolean hasOlder = false;
    private boolean loadingOlder = false;
    private boolean stopped = false;
    private long quietUntil = 0;

    ThreadPager(MainActivity activity) {
        this.a = activity;
        this.scroll = new ScrollView(activity);
        this.thread = Ui.col(activity);
        Ui.pad(thread, activity, 12, 12, 12, 12);

        this.header = Ui.text(activity, "Load earlier messages", 12.5f, Ui.ACCENT);
        header.setGravity(Gravity.CENTER);
        header.setMinimumHeight(Ui.dp(activity, 48));
        header.setPadding(Ui.dp(activity, 8), Ui.dp(activity, 10), Ui.dp(activity, 8), Ui.dp(activity, 12));
        header.setVisibility(View.GONE);
        header.setClickable(true);
        header.setFocusable(true);
        header.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                onHeaderTap();
            }
        });

        scroll.addView(thread, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        scroll.getViewTreeObserver().addOnScrollChangedListener(new ViewTreeObserver.OnScrollChangedListener() {
            public void onScrollChanged() {
                onScroll();
            }
        });
    }

    ScrollView scroll() {
        return scroll;
    }

    List<JSONObject> messages() {
        return messages;
    }

    boolean isEmpty() {
        return messages.isEmpty() && pending.isEmpty();
    }

    void renderer(Renderer value) {
        renderer = value;
    }

    void olderLoader(OlderLoader value) {
        loader = value;
    }

    void emptyText(String value) {
        emptyText = value == null ? "No messages yet." : value;
    }

    /** Drops everything without asking the server (screen switch, reload). */
    void reset() {
        messages.clear();
        pending.clear();
        windowStart = 0;
        windowEnd = 0;
        hasOlder = false;
        loadingOlder = false;
        paint(false);
    }

    /** Replaces the thread with a full first page and enables older paging. */
    void setMessages(JSONArray all, boolean more) {
        if (stopped) return;
        boolean wasEmpty = messages.isEmpty();
        messages.clear();
        if (all != null) {
            for (int i = 0; i < all.length(); i += 1) {
                JSONObject message = all.optJSONObject(i);
                if (message != null) messages.add(message);
            }
        }
        hasOlder = more;
        loadingOlder = false;
        windowEnd = messages.size();
        windowStart = Math.max(0, messages.size() - WINDOW);
        paint(wasEmpty || isAtBottom());
    }

    /**
     * Merges a fresh tail page (reactions/edits/deletes) without discarding any
     * older history the reader has already paged into memory.
     */
    void mergeLatest(JSONArray latest, boolean moreFromLatest) {
        if (stopped) return;
        if (messages.isEmpty()) {
            setMessages(latest, moreFromLatest);
            return;
        }
        boolean wasAtBottom = isAtBottom() && windowEnd >= messages.size();
        int anchorChildIdx = firstVisibleBubbleChildIndex();
        int anchorMsgIdx = anchorChildIdx >= 1 ? windowStart + (anchorChildIdx - 1) : windowStart;
        int anchorOffset = (anchorChildIdx >= 1 && anchorChildIdx < thread.getChildCount())
                ? thread.getChildAt(anchorChildIdx).getTop() - scroll.getScrollY()
                : 0;

        long splitId = Long.MAX_VALUE;
        if (latest != null) {
            for (int i = 0; i < latest.length(); i += 1) {
                JSONObject m = latest.optJSONObject(i);
                if (m != null && m.optLong("id", 0) > 0) {
                    splitId = m.optLong("id", 0);
                    break;
                }
            }
        }

        List<JSONObject> merged = new ArrayList<JSONObject>();
        boolean keptOlder = false;
        if (latest != null && latest.length() > 0 && splitId < Long.MAX_VALUE) {
            for (JSONObject oldMsg : messages) {
                long id = oldMsg.optLong("id", 0);
                if (id > 0 && id < splitId) {
                    merged.add(oldMsg);
                    keptOlder = true;
                }
            }
        }
        if (latest != null) {
            for (int i = 0; i < latest.length(); i += 1) {
                JSONObject m = latest.optJSONObject(i);
                if (m != null) merged.add(m);
            }
        }

        messages.clear();
        messages.addAll(merged);
        if (!keptOlder) hasOlder = moreFromLatest;
        loadingOlder = false;

        if (wasAtBottom) {
            windowEnd = messages.size();
            windowStart = Math.max(0, windowEnd - WINDOW);
            paint(true);
            return;
        }
        windowStart = Math.max(0, Math.min(windowStart, Math.max(0, messages.size() - 1)));
        int targetEnd = Math.max(windowEnd, Math.min(messages.size(), windowStart + WINDOW));
        windowEnd = Math.min(messages.size(), Math.min(targetEnd, windowStart + MAX));
        paint(false);
        if (!messages.isEmpty()) {
            keepAnchorAtMessage(Math.min(anchorMsgIdx, messages.size() - 1), anchorOffset);
        }
    }

    /** Adds messages that arrived after the newest one already held. */
    void append(JSONArray newer) {
        if (stopped || newer == null || newer.length() == 0) return;
        long newest = newestId();
        List<JSONObject> added = new ArrayList<JSONObject>();
        for (int i = 0; i < newer.length(); i += 1) {
            JSONObject message = newer.optJSONObject(i);
            if (message == null) continue;
            long id = message.optLong("id", 0);
            if (id <= newest) continue;
            newest = id;
            String cid = message.optString("clientId", "");
            if (cid.length() > 0) removePending(cid);
            messages.add(message);
            added.add(message);
        }
        if (added.isEmpty()) return;

        boolean atBottom = isAtBottom();
        // When the reader is scrolled back into older history (bottom window trimmed),
        // keep newly arrived messages buffered until they scroll back down.
        if (windowEnd < messages.size() - added.size()) {
            return;
        }
        if (!atBottom && (windowEnd - windowStart) >= MAX) {
            return;
        }
        windowEnd = messages.size();
        if (atBottom) {
            int excess = (windowEnd - windowStart) - WINDOW;
            if (excess > 0) {
                windowStart += excess;
                trimTop(excess);
            }
        } else if ((windowEnd - windowStart) > MAX) {
            windowEnd = windowStart + MAX;
            return;
        }
        if (renderer != null) {
            for (JSONObject message : added) thread.addView(renderer.view(message));
        }
        updateHeader();
        if (atBottom) scrollToBottom();
    }

    /** Repaints the current window; used after edits, reactions and polls. */
    void repaint(boolean toBottom) {
        paint(toBottom);
    }

    /** Scrolls to an already-loaded message id, shifting the window if needed. */
    boolean scrollToMessage(long targetId) {
        if (stopped || targetId <= 0) return false;
        int idx = -1;
        for (int i = 0; i < messages.size(); i += 1) {
            if (messages.get(i).optLong("id", 0) == targetId) {
                idx = i;
                break;
            }
        }
        if (idx < 0) return false;
        if (idx < windowStart || idx >= windowEnd) {
            windowStart = Math.max(0, idx - 12);
            windowEnd = Math.min(messages.size(), windowStart + WINDOW);
            paint(false);
        }
        final int childIdx = 1 + (idx - windowStart);
        scroll.post(new Runnable() {
            public void run() {
                if (stopped) return;
                if (childIdx >= 0 && childIdx < thread.getChildCount()) {
                    View target = thread.getChildAt(childIdx);
                    scroll.smoothScrollTo(0, Math.max(0, target.getTop() - Ui.dp(a, 16)));
                }
            }
        });
        return true;
    }

    void addPending(String clientId, View view) {
        if (stopped || view == null) return;
        pending.put(clientId, view);
        thread.addView(view);
        scrollToBottom();
    }

    void removePending(String clientId) {
        View view = pending.remove(clientId);
        if (view != null && view.getParent() == thread) thread.removeView(view);
    }

    void showNotice(String text) {
        if (stopped) return;
        thread.removeAllViews();
        TextView note = Ui.text(a, text, 13.5f, Ui.MUTED);
        note.setGravity(Gravity.CENTER);
        note.setPadding(0, Ui.dp(a, 30), 0, 0);
        thread.addView(note);
    }

    void stop() {
        stopped = true;
        quietUntil = 0;
    }

    long newestId() {
        if (messages.isEmpty()) return 0;
        return messages.get(messages.size() - 1).optLong("id", 0);
    }

    long oldestId() {
        if (messages.isEmpty()) return 0;
        return messages.get(0).optLong("id", 0);
    }

    /* ---------------------------------------------------------------- paint */

    private void paint(boolean toBottom) {
        if (stopped) return;
        int end = Math.min(windowEnd, messages.size());
        thread.removeAllViews();
        thread.addView(header);
        updateHeader();
        if (renderer != null) {
            for (int i = windowStart; i < end; i += 1) {
                thread.addView(renderer.view(messages.get(i)));
            }
        }
        for (View view : pending.values()) thread.addView(view);
        if (messages.isEmpty() && pending.isEmpty()) {
            TextView empty = Ui.text(a, emptyText, 13.5f, Ui.MUTED);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(0, Ui.dp(a, 24), 0, 0);
            thread.addView(empty);
        }
        if (toBottom) scrollToBottom();
    }

    private void updateHeader() {
        if (messages.isEmpty()) {
            header.setVisibility(View.GONE);
            return;
        }
        header.setVisibility(View.VISIBLE);
        if (loadingOlder) {
            header.setText("Loading earlier messages…");
            header.setTextColor(Ui.MUTED);
            header.setContentDescription("Loading earlier messages");
        } else if (windowStart > 0 || hasOlder) {
            header.setText("Load earlier messages");
            header.setTextColor(Ui.ACCENT);
            header.setContentDescription("Load earlier messages");
        } else {
            header.setText("Beginning of conversation");
            header.setTextColor(Ui.MUTED);
            header.setContentDescription("Beginning of conversation");
        }
    }

    /** Removes the oldest bubbles from the top so the view count stays bounded. */
    private void trimTop(int count) {
        int left = count;
        while (left > 0 && thread.getChildCount() > 1) {
            thread.removeViewAt(1);
            left -= 1;
        }
    }

    private void scrollToBottom() {
        scroll.post(new Runnable() {
            public void run() {
                if (!stopped) scroll.fullScroll(View.FOCUS_DOWN);
            }
        });
    }

    /** Centers the inflated window on targetId, scrolls to it, and briefly highlights the row. */
    void scrollToMessageId(final long targetId) {
        if (stopped || targetId <= 0) return;
        int idx = -1;
        for (int i = 0; i < messages.size(); i += 1) {
            if (messages.get(i).optLong("id", 0) == targetId) {
                idx = i;
                break;
            }
        }
        if (idx < 0) return;
        if (idx < windowStart || idx >= windowEnd) {
            int half = WINDOW / 2;
            windowStart = Math.max(0, idx - half);
            windowEnd = Math.min(messages.size(), windowStart + WINDOW);
        }
        final int targetIdx = idx;
        paint(false);
        quietUntil = System.currentTimeMillis() + QUIET_MS;
        final ViewTreeObserver observer = thread.getViewTreeObserver();
        if (!observer.isAlive()) return;
        observer.addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
            public void onGlobalLayout() {
                ViewTreeObserver current = thread.getViewTreeObserver();
                if (current.isAlive()) current.removeOnGlobalLayoutListener(this);
                int childIdx = (targetIdx - windowStart) + 1;
                if (childIdx >= 1 && childIdx < thread.getChildCount()) {
                    final View targetView = thread.getChildAt(childIdx);
                    scroll.scrollTo(0, Math.max(0, targetView.getTop() - Ui.dp(a, 56)));
                    targetView.setBackgroundColor(0x338B7CFF);
                    a.handler().postDelayed(new Runnable() {
                        public void run() {
                            if (!stopped) targetView.setBackgroundColor(0x00000000);
                        }
                    }, 1500);
                }
                quietUntil = System.currentTimeMillis() + QUIET_MS;
            }
        });
    }

    private boolean isAtBottom() {
        View child = scroll.getChildAt(0);
        if (child == null || scroll.getHeight() == 0) return true;
        return child.getHeight() - scroll.getHeight() - scroll.getScrollY() <= Ui.dp(a, 24);
    }

    private boolean isAtTop() {
        return scroll.getScrollY() <= Ui.dp(a, TRIGGER_DP);
    }

    private int firstVisibleBubbleChildIndex() {
        int top = scroll.getScrollY();
        for (int i = 1; i < thread.getChildCount(); i += 1) {
            View child = thread.getChildAt(i);
            if (child.getBottom() > top) return i;
        }
        return thread.getChildCount() > 1 ? 1 : -1;
    }

    /**
     * Keeps the exact visible message row under the reader's eye after
     * prepending older bubbles or sliding the inflated window (even when
     * bubbles at the far end are trimmed to enforce MAX).
     */
    private void keepAnchorAtMessage(final int targetMsgIdx, final int anchorTopOffset) {
        quietUntil = System.currentTimeMillis() + QUIET_MS;
        final ViewTreeObserver observer = thread.getViewTreeObserver();
        if (!observer.isAlive()) return;
        observer.addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
            public void onGlobalLayout() {
                ViewTreeObserver current = thread.getViewTreeObserver();
                if (current.isAlive()) current.removeOnGlobalLayoutListener(this);
                int childIdx = (targetMsgIdx - windowStart) + 1;
                if (childIdx >= 1 && childIdx < thread.getChildCount()) {
                    View anchorView = thread.getChildAt(childIdx);
                    scroll.scrollTo(0, Math.max(0, anchorView.getTop() - anchorTopOffset));
                }
                quietUntil = System.currentTimeMillis() + QUIET_MS;
            }
        });
    }

    /* --------------------------------------------------------------- paging */

    private void onScroll() {
        if (stopped || loadingOlder) return;
        if (System.currentTimeMillis() < quietUntil) return;
        if (isAtTop()) {
            if (windowStart > 0) revealEarlier();
            else if (hasOlder) loadOlder();
            return;
        }
        if (isAtBottom() && windowEnd < messages.size()) revealLater();
    }

    private void onHeaderTap() {
        if (stopped || loadingOlder) return;
        if (windowStart > 0) revealEarlier();
        else if (hasOlder) loadOlder();
    }

    private void revealEarlier() {
        int next = Math.max(0, windowStart - REVEAL);
        if (next == windowStart) return;
        int anchorChildIdx = firstVisibleBubbleChildIndex();
        int anchorMsgIdx = anchorChildIdx >= 1 ? windowStart + (anchorChildIdx - 1) : windowStart;
        int anchorOffset = (anchorChildIdx >= 1 && anchorChildIdx < thread.getChildCount())
                ? thread.getChildAt(anchorChildIdx).getTop() - scroll.getScrollY()
                : 0;
        windowStart = next;
        if (windowEnd - windowStart > MAX) windowEnd = windowStart + MAX;
        paint(false);
        keepAnchorAtMessage(anchorMsgIdx, anchorOffset);
    }

    private void revealLater() {
        if (windowEnd >= messages.size()) return;
        int anchorChildIdx = firstVisibleBubbleChildIndex();
        int anchorMsgIdx = anchorChildIdx >= 1 ? windowStart + (anchorChildIdx - 1) : windowStart;
        int anchorOffset = (anchorChildIdx >= 1 && anchorChildIdx < thread.getChildCount())
                ? thread.getChildAt(anchorChildIdx).getTop() - scroll.getScrollY()
                : 0;
        windowEnd = Math.min(messages.size(), windowEnd + REVEAL);
        if (windowEnd - windowStart > MAX) windowStart = windowEnd - MAX;
        paint(false);
        keepAnchorAtMessage(anchorMsgIdx, anchorOffset);
    }

    private void loadOlder() {
        if (stopped || loadingOlder || loader == null || messages.isEmpty()) return;
        long before = oldestId();
        if (before <= 0) return;

        loadingOlder = true;
        updateHeader();

        loader.load(before, new Reply() {
            public void done(JSONArray older, boolean more) {
                if (stopped) return;
                loadingOlder = false;
                int prevStart = windowStart;
                int visible = windowEnd - windowStart;
                int anchorChildIdx = firstVisibleBubbleChildIndex();
                int anchorMsgBeforeInsert = anchorChildIdx >= 1
                        ? prevStart + (anchorChildIdx - 1)
                        : prevStart;
                int anchorOffset = (anchorChildIdx >= 1 && anchorChildIdx < thread.getChildCount())
                        ? thread.getChildAt(anchorChildIdx).getTop() - scroll.getScrollY()
                        : 0;

                int inserted = insertOlder(older);
                hasOlder = more && inserted > 0;
                if (inserted == 0) {
                    updateHeader();
                    return;
                }
                int targetMsgIdx = anchorMsgBeforeInsert + inserted;
                windowStart = 0;
                windowEnd = Math.min(messages.size(), Math.max(WINDOW, Math.min(MAX, visible + inserted)));
                paint(false);
                keepAnchorAtMessage(targetMsgIdx, anchorOffset);
            }

            public void failed() {
                if (stopped) return;
                loadingOlder = false;
                updateHeader();
                a.toast("Couldn't load earlier messages.");
            }
        });
    }

    /** Inserts a server page in front of the oldest message held. */
    private int insertOlder(JSONArray older) {
        if (older == null || older.length() == 0) return 0;
        long oldest = oldestId();
        List<JSONObject> page = new ArrayList<JSONObject>();
        for (int i = 0; i < older.length(); i += 1) {
            JSONObject message = older.optJSONObject(i);
            if (message == null) continue;
            long id = message.optLong("id", 0);
            if (id <= 0) continue;
            if (oldest > 0 && id >= oldest) continue;
            page.add(message);
        }
        if (page.isEmpty()) return 0;
        messages.addAll(0, page);
        return page.size();
    }
}
