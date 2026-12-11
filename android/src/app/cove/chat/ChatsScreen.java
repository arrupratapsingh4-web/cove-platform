package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Cove Home screen adapted for Android: Pinned Spaces quick bar, Message Requests,
 * and Discord-style Direct Messages (only active conversations, 5 initially visible
 * inside an independently scrollable list, newest first).
 */
final class ChatsScreen implements MainActivity.Screen {

    private final MainActivity a;
    private LinearLayout pinnedHost;
    private LinearLayout reqHost;
    private LinearLayout dmList;
    private ScrollView dmScroll;
    private TextView dmCountHint;
    private TextView catchupBtn;
    private Runnable poll;
    private boolean stopped = false;
    private boolean loading = false;

    ChatsScreen(MainActivity activity) {
        this.a = activity;
    }

    View build() {
        a.setScreen(this);

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);

        LinearLayout header = Ui.row(a);
        Ui.pad(header, a, 20, 18, 14, 6);
        header.addView(Ui.bold(a, "Home", 24f, Ui.TEXT),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView refresh = Ui.text(a, "Refresh", 13f, Ui.ACCENT);
        refresh.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(refresh, a);
        refresh.setPadding(Ui.dp(a, 12), Ui.dp(a, 6), Ui.dp(a, 4), Ui.dp(a, 6));
        refresh.setContentDescription("Refresh home");
        refresh.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                load();
            }
        });
        header.addView(refresh);
        root.addView(header);

        HorizontalScrollView actionScroll = new HorizontalScrollView(a);
        actionScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout actions = Ui.row(a);
        Ui.pad(actions, a, 20, 2, 14, 10);

        catchupBtn = Ui.button(a, "Catch-up", Ui.FIELD, Ui.ACCENT);
        catchupBtn.setTextSize(12f);
        Ui.pad(catchupBtn, a, 10, 7, 10, 7);
        catchupBtn.setContentDescription("Quick Catch-up");
        LinearLayout.LayoutParams cup = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cup.rightMargin = Ui.dp(a, 6);
        catchupBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                CatchupDialog.show(a);
            }
        });
        actions.addView(catchupBtn, cup);

        TextView remBtn = Ui.button(a, "⏰ Reminders", Ui.FIELD, Ui.TEXT);
        remBtn.setTextSize(12f);
        Ui.pad(remBtn, a, 10, 7, 10, 7);
        remBtn.setContentDescription("Message reminders");
        LinearLayout.LayoutParams rmp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rmp.rightMargin = Ui.dp(a, 6);
        remBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                RemindersDialog.show(a);
            }
        });
        actions.addView(remBtn, rmp);

        TextView savedBtn = Ui.button(a, "Saved", Ui.FIELD, Ui.TEXT);
        savedBtn.setTextSize(12f);
        Ui.pad(savedBtn, a, 10, 7, 10, 7);
        savedBtn.setContentDescription("Saved messages");
        LinearLayout.LayoutParams svp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        svp.rightMargin = Ui.dp(a, 6);
        savedBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                SavedDialog.show(a);
            }
        });
        actions.addView(savedBtn, svp);

        TextView newDm = Ui.button(a, "+ DM", Ui.FIELD, Ui.ACCENT);
        newDm.setTextSize(12.5f);
        Ui.pad(newDm, a, 12, 7, 12, 7);
        newDm.setContentDescription("Start a direct message");
        newDm.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openNewDmPicker();
            }
        });
        actions.addView(newDm);
        actionScroll.addView(actions);
        root.addView(actionScroll);

        ScrollView outerScroll = new ScrollView(a);
        LinearLayout body = Ui.col(a);
        Ui.pad(body, a, 14, 4, 14, 24);
        outerScroll.addView(body, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(outerScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        pinnedHost = Ui.col(a);
        body.addView(pinnedHost);

        reqHost = Ui.col(a);
        body.addView(reqHost);

        LinearLayout dmHeader = Ui.row(a);
        Ui.pad(dmHeader, a, 4, 14, 4, 6);
        dmHeader.addView(Ui.bold(a, "DIRECT MESSAGES", 11.5f, Ui.MUTED),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        dmCountHint = Ui.text(a, "", 11f, Ui.MUTED);
        dmHeader.addView(dmCountHint);
        body.addView(dmHeader);

        dmScroll = new ScrollView(a);
        dmScroll.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
        dmScroll.setOnTouchListener(new View.OnTouchListener() {
            public boolean onTouch(View v, MotionEvent event) {
                if (v.getParent() != null) v.getParent().requestDisallowInterceptTouchEvent(true);
                return false;
            }
        });
        dmList = Ui.col(a);
        Ui.pad(dmList, a, 8, 8, 8, 8);
        dmScroll.addView(dmList, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        body.addView(dmScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        JSONArray cachedSpaces = DataCache.array(a.session, "spaces");
        renderPinnedSpaces(cachedSpaces);
        JSONArray cached = DataCache.array(a.session, "dms");
        if (cached != null) render(cached, DataCache.array(a.session, "dm_requests"));
        load();

        poll = new Runnable() {
            public void run() {
                if (stopped) return;
                load();
                a.handler().postDelayed(poll, 9000);
            }
        };
        a.handler().postDelayed(poll, 9000);

        return root;
    }

    private void load() {
        if (loading || stopped) return;
        loading = true;
        final String account = a.session.userId;
        a.api.exec("GET", "/api/bootstrap", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                loading = false;
                if (stopped || !account.equals(a.session.userId)) return;

                JSONObject p = body.optJSONObject("profile");
                if (p != null) {
                    DataCache.putObject(a.session, "me-profile", p);
                    a.maybePromptUsername(p);
                    String t = p.optString("theme", "dark");
                    String acc = Ui.normalizeAccent(p.optString("accent", "violet"));
                    String l = p.optString("layout", "comfortable");
                    a.session.sound = p.optBoolean("sound", true);
                    a.session.dndEnabled = p.optBoolean("dndEnabled", false);
                    a.session.dndStart = p.optString("dndStart", "22:00");
                    a.session.dndEnd = p.optString("dndEnd", "07:00");
                    if (!t.equals(a.session.theme) || !acc.equals(a.session.accent) || !l.equals(a.session.layout)) {
                        a.applyAppearanceNow(t, acc, l);
                    } else {
                        a.session.save(a);
                    }
                }

                JSONObject prefs = body.optJSONObject("prefs");
                if (prefs != null) {
                    Session.syncSpacePrefs(a, prefs.optJSONObject("spaces"));
                    Session.syncFriendPrefs(a, prefs.optJSONObject("friends"));
                }

                JSONObject dms = body.optJSONObject("dms");
                if (dms != null) {
                    JSONArray conversations = dms.optJSONArray("conversations");
                    JSONArray requests = dms.optJSONArray("requests");
                    DataCache.putArray(a.session, "dms", conversations);
                    DataCache.putArray(a.session, "dm_requests", requests);
                    render(conversations, requests);
                }

                JSONArray spaces = body.optJSONArray("spaces");
                DataCache.putArray(a.session, "spaces", spaces);
                renderPinnedSpaces(spaces);
                int totalSpaceUnread = 0;
                for (int i = 0; spaces != null && i < spaces.length(); i += 1) {
                    JSONObject s = spaces.optJSONObject(i);
                    if (s != null && Session.spaceBadgeEnabled(a, s.optString("id", ""))) {
                        totalSpaceUnread += s.optInt("unread", 0);
                    }
                }
                a.setTabBadge("spaces", totalSpaceUnread);

                JSONObject friendsObj = body.optJSONObject("friends");
                if (friendsObj != null) {
                    JSONArray pend = friendsObj.optJSONArray("pending");
                    a.setTabBadge("friends", pend == null ? 0 : pend.length());
                }

                JSONObject catchup = body.optJSONObject("catchup");
                if (catchup != null && catchupBtn != null) {
                    int total = catchup.optInt("totalUnread", 0);
                    catchupBtn.setText(total > 0 ? "Catch-up (" + total + ")" : "Catch-up");
                }
            }

            public void fail(String message, int status) {
                loading = false;
                if (dmList != null && dmList.getChildCount() == 0) showNote(message);
            }
        });
    }

    private void renderPinnedSpaces(JSONArray spaces) {
        if (stopped || pinnedHost == null) return;
        pinnedHost.removeAllViews();
        java.util.List<JSONObject> pinned = new java.util.ArrayList<JSONObject>();
        for (int i = 0; spaces != null && i < spaces.length(); i += 1) {
            JSONObject s = spaces.optJSONObject(i);
            if (s != null && s.optBoolean("pinned", false)) pinned.add(s);
        }
        if (pinned.isEmpty()) return;

        TextView label = Ui.bold(a, "PINNED SPACES", 11.5f, Ui.MUTED);
        label.setPadding(Ui.dp(a, 4), Ui.dp(a, 6), 0, Ui.dp(a, 6));
        pinnedHost.addView(label);

        HorizontalScrollView hScroll = new HorizontalScrollView(a);
        hScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout strip = Ui.row(a);
        for (final JSONObject s : pinned) {
            final String slug = s.optString("id", "");
            final String name = s.optString("name", "Space");
            int unread = s.optInt("unread", 0);

            LinearLayout chip = Ui.row(a);
            chip.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
            Ui.pad(chip, a, 10, 8, 12, 8);
            chip.setMinimumHeight(Ui.dp(a, 48));
            chip.setClickable(true);
            chip.setFocusable(true);
            chip.setContentDescription("Open pinned space " + name + (unread > 0 ? ", " + unread + " unread" : ""));
            chip.addView(Ui.spaceAvatarView(a, a.session, name, s.optString("iconUrl", ""), 32));
            TextView tv = Ui.bold(a, name, 13f, Ui.TEXT);
            tv.setPadding(Ui.dp(a, 8), 0, 0, 0);
            chip.addView(tv);
            if (unread > 0 && Session.spaceBadgeEnabled(a, slug)) {
                TextView badge = Ui.bold(a, unread > 99 ? "99+" : String.valueOf(unread), 10.5f, Ui.ON_ACCENT);
                badge.setBackground(Ui.round(Ui.ACCENT, Ui.dp(a, 9)));
                badge.setPadding(Ui.dp(a, 6), Ui.dp(a, 2), Ui.dp(a, 6), Ui.dp(a, 2));
                LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                bp.leftMargin = Ui.dp(a, 6);
                chip.addView(badge, bp);
            }
            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    a.openSpace(slug, name);
                }
            });
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(a, 8);
            strip.addView(chip, cp);
        }
        hScroll.addView(strip);
        pinnedHost.addView(hScroll);
    }

    private void render(JSONArray conversations, JSONArray requests) {
        if (stopped) return;
        reqHost.removeAllViews();
        dmList.removeAllViews();

        int incomingCount = 0;
        if (requests != null) {
            for (int i = 0; i < requests.length(); i += 1) {
                JSONObject req = requests.optJSONObject(i);
                if (req == null || !req.optBoolean("incoming", false)) continue;
                if (incomingCount == 0) {
                    TextView sec = Ui.bold(a, "MESSAGE REQUESTS", 11.5f, Ui.MUTED);
                    sec.setPadding(Ui.dp(a, 4), Ui.dp(a, 14), 0, Ui.dp(a, 6));
                    reqHost.addView(sec);
                }
                incomingCount += 1;
                reqHost.addView(requestRow(req));
            }
        }

        int convCount = 0;
        int totalUnread = incomingCount;
        if (conversations != null) {
            for (int i = 0; i < conversations.length(); i += 1) {
                JSONObject conversation = conversations.optJSONObject(i);
                if (conversation == null || conversation.optJSONObject("lastMessage") == null) continue;
                convCount += 1;
                JSONObject other = conversation.optJSONObject("other");
                String oid = other == null ? "" : other.optString("id", "");
                if (oid.length() == 0 || Session.friendBadge(a, oid)) {
                    totalUnread += conversation.optInt("unread", 0);
                }
                dmList.addView(row(conversation));
            }
        }
        a.setTabBadge("chats", totalUnread);

        if (convCount == 0) {
            dmCountHint.setText("");
            dmScroll.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            showNote("No conversations yet.\nTap + DM above or Message on a friend.");
            return;
        }

        // Discord-style sidebar behavior: 5 most recent conversations visible initially,
        // independently scrollable when more than 5 conversations exist, scaled for large fonts.
        if (convCount > 5) {
            dmCountHint.setText("5 of " + convCount + " · scroll");
            float fScale = Math.max(1f, a.getResources().getConfiguration().fontScale);
            int approxFiveRows = Math.round(Ui.dp(a, 78) * 5 * fScale) + Ui.dp(a, 16);
            dmScroll.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, approxFiveRows));
        } else {
            dmCountHint.setText(convCount + (convCount == 1 ? " chat" : " chats"));
            dmScroll.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }
    }

    private View requestRow(JSONObject req) {
        final int rid = req.optInt("id", 0);
        JSONObject other = req.optJSONObject("other");
        final String name = Ui.nameOf(other);
        String handle = other == null ? "" : other.optString("username", "");

        LinearLayout card = Ui.row(a);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
        Ui.pad(card, a, 12, 10, 12, 10);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 8);
        card.setLayoutParams(params);

        card.addView(Ui.avatarView(a, a.session, name, other == null ? "" : other.optString("avatarUrl", ""), 38));
        LinearLayout col = Ui.col(a);
        LinearLayout.LayoutParams colParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        colParams.leftMargin = Ui.dp(a, 10);
        card.addView(col, colParams);
        col.addView(Ui.bold(a, name, 14f, Ui.TEXT));
        col.addView(Ui.text(a, handle.length() > 0 ? "@" + handle + " · wants to message you" : "Message request", 12f, Ui.MUTED));

        TextView accept = Ui.button(a, "Accept", Ui.ACCENT, Ui.ON_ACCENT);
        accept.setTextSize(12f);
        accept.setContentDescription("Accept message request from " + name);
        Ui.pad(accept, a, 10, 6, 10, 6);
        accept.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.api.exec("POST", "/api/dms/requests/" + rid + "/accept", new JSONObject(), null, new Api.Done() {
                    public void ok(JSONObject body) {
                        int convId = body.optInt("conversationId", 0);
                        if (convId > 0) a.openDm(convId, name);
                        else load();
                    }
                    public void fail(String message, int status) { a.toast(message); }
                });
            }
        });
        card.addView(accept);

        TextView decline = Ui.button(a, "Decline", Ui.FIELD, Ui.MUTED);
        decline.setTextSize(12f);
        decline.setContentDescription("Decline message request from " + name);
        Ui.pad(decline, a, 10, 6, 10, 6);
        LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dp.leftMargin = Ui.dp(a, 6);
        decline.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.api.exec("POST", "/api/dms/requests/" + rid + "/decline", new JSONObject(), null, new Api.Done() {
                    public void ok(JSONObject body) { load(); }
                    public void fail(String message, int status) { a.toast(message); }
                });
            }
        });
        card.addView(decline, dp);
        return card;
    }

    private View row(JSONObject conversation) {
        final int id = conversation.optInt("id", 0);
        JSONObject other = conversation.optJSONObject("other");
        final String name = Ui.nameOf(other);
        String otherId = other == null ? "" : other.optString("id", "");
        String handle = other == null ? "" : other.optString("username", "");
        boolean online = other != null && "online".equals(other.optString("status", ""));
        JSONObject last = conversation.optJSONObject("lastMessage");
        int unread = conversation.optInt("unread", 0);

        LinearLayout row = Ui.row(a);
        row.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 12)));
        Ui.pad(row, a, 10, Ui.COMPACT ? 7 : 10, 10, Ui.COMPACT ? 7 : 10);
        row.setMinimumHeight(Ui.dp(a, 64));
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowParams.bottomMargin = Ui.dp(a, 6);
        row.setLayoutParams(rowParams);
        row.setClickable(true);
        row.setFocusable(true);
        final String otherIdFinal = otherId;
        row.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.openDm(id, name);
            }
        });
        row.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View view) {
                java.util.ArrayList<Menus.Item> actions = new java.util.ArrayList<Menus.Item>();
                actions.add(Menus.item("✉", "Open chat", new Runnable() {
                    public void run() { a.openDm(id, name); }
                }));
                if (otherIdFinal.length() > 0) {
                    actions.add(Menus.item("👤", "View profile", new Runnable() {
                        public void run() { ProfileDialog.show(a, otherIdFinal, name); }
                    }));
                    actions.add(Menus.item("🔔", "Notifications", new Runnable() {
                        public void run() { editDmNotifications(otherIdFinal, name); }
                    }));
                }
                Menus.show(a, name, "Direct Message", actions.toArray(new Menus.Item[0]));
                return true;
            }
        });

        FrameLayout avWrap = new FrameLayout(a);
        avWrap.addView(Ui.avatarView(a, a.session, name,
                other == null ? "" : other.optString("avatarUrl", ""), 42));
        if (online) {
            View dot = new View(a);
            dot.setBackground(Ui.round(Ui.OK, Ui.dp(a, 6)));
            FrameLayout.LayoutParams dp = new FrameLayout.LayoutParams(Ui.dp(a, 11), Ui.dp(a, 11));
            dp.gravity = Gravity.BOTTOM | Gravity.END;
            avWrap.addView(dot, dp);
        }
        row.addView(avWrap);

        LinearLayout column = Ui.col(a);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.leftMargin = Ui.dp(a, 12);
        row.addView(column, columnParams);

        LinearLayout topLine = Ui.row(a);
        TextView titleView = Ui.bold(a, name, 15f, Ui.TEXT);
        topLine.addView(titleView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        long ts = last == null ? 0 : last.optLong("createdAt", 0);
        if (ts > 0) {
            topLine.addView(Ui.text(a, Ui.clock(ts), 10.5f, Ui.MUTED));
        }
        column.addView(topLine);

        String preview;
        if (last == null) {
            preview = handle.length() > 0 ? "@" + handle : "No messages yet";
        } else {
            String text = last.optString("body", "");
            if (text.length() == 0) text = "Attachment";
            preview = (last.optBoolean("mine", false) ? "You: " : "") + text;
        }
        if (preview.length() > 64) preview = preview.substring(0, 64) + "…";
        TextView previewView = Ui.text(a, preview, 13f, Ui.MUTED);
        previewView.setMaxLines(2);
        previewView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        previewView.setPadding(0, Ui.dp(a, 3), 0, 0);
        column.addView(previewView);

        row.setContentDescription(name + (online ? ", online" : "") + ", " + preview
                + (unread > 0 ? ", " + unread + " unread" : ""));

        boolean showBadge = unread > 0 && (otherId.length() == 0 || Session.friendBadge(a, otherId));
        if (showBadge) {
            TextView badge = Ui.bold(a, unread > 99 ? "99+" : String.valueOf(unread), 11f, Ui.ON_ACCENT);
            badge.setGravity(Gravity.CENTER);
            badge.setBackground(Ui.round(Ui.ACCENT, Ui.dp(a, 10)));
            badge.setPadding(Ui.dp(a, 7), Ui.dp(a, 2), Ui.dp(a, 7), Ui.dp(a, 2));
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            bp.leftMargin = Ui.dp(a, 6);
            row.addView(badge, bp);
        }

        return row;
    }

    private void openNewDmPicker() {
        a.api.exec("GET", "/api/friends", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped) return;
                final JSONArray friends = body.optJSONArray("friends");
                if (friends == null || friends.length() == 0) {
                    a.toast("Add a friend first in Friends to start a DM.");
                    return;
                }
                String[] names = new String[friends.length()];
                for (int i = 0; i < friends.length(); i += 1) {
                    names[i] = Ui.nameOf(friends.optJSONObject(i));
                }
                new AlertDialog.Builder(a)
                        .setTitle("New Direct Message")
                        .setItems(names, new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface dialog, int which) {
                                JSONObject f = friends.optJSONObject(which);
                                if (f == null) return;
                                final String fid = f.optString("id", "");
                                final String fname = Ui.nameOf(f);
                                JSONObject payload = new JSONObject();
                                try { payload.put("accountId", fid); } catch (Exception ignored) { }
                                a.api.exec("POST", "/api/dms", payload, null, new Api.Done() {
                                    public void ok(JSONObject res) {
                                        int cid = res.optInt("conversationId", 0);
                                        if (cid > 0) a.openDm(cid, fname);
                                        else if (res.optBoolean("requested", false)) a.toast("Message request sent.");
                                    }
                                    public void fail(String message, int status) { a.toast(message); }
                                });
                            }
                        })
                        .setNegativeButton("Cancel", null)
                        .show();
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void editDmNotifications(final String accountId, String friendName) {
        final boolean[] checked = {
                Session.friendBadge(a, accountId),
                Session.friendSound(a, accountId),
        };
        new AlertDialog.Builder(a)
                .setTitle("Notifications · " + friendName)
                .setMultiChoiceItems(
                        new String[]{"Notification badge", "Notification sound"},
                        new boolean[]{checked[0], checked[1]},
                        new DialogInterface.OnMultiChoiceClickListener() {
                            public void onClick(DialogInterface d, int which, boolean on) {
                                checked[which] = on;
                            }
                        })
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        Session.setFriendBadge(a, accountId, checked[0]);
                        Session.setFriendSound(a, accountId, checked[1]);
                        JSONObject p = new JSONObject();
                        try { p.put("badge", checked[0]); p.put("sound", checked[1]); } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/prefs/friends/" + accountId, p, null, null);
                        a.toast("Notification settings saved.");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void showNote(String message) {
        dmList.removeAllViews();
        TextView note = Ui.text(a, message, 14f, Ui.MUTED);
        note.setGravity(Gravity.CENTER);
        note.setPadding(Ui.dp(a, 18), Ui.dp(a, 28), Ui.dp(a, 18), Ui.dp(a, 28));
        dmList.addView(note);
    }

    public void stop() {
        stopped = true;
        if (poll != null) a.handler().removeCallbacks(poll);
    }
}
