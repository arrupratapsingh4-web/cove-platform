package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** Friends, incoming requests, and ways to add someone by username. */
final class FriendsScreen implements MainActivity.Screen {

    private final MainActivity a;
    private LinearLayout body;
    private EditText handle;
    private LinearLayout searchResults;
    private LinearLayout tabsHost;
    private LinearLayout contentHost;
    private String tab = "all";
    private JSONArray friends;
    private JSONArray pending;
    private JSONArray sent;
    private JSONArray blocked;
    private Runnable poll;
    private Runnable pendingSearch;
    private int searchSeq = 0;
    private boolean stopped = false;
    private boolean loading = false;

    FriendsScreen(MainActivity activity) {
        this.a = activity;
    }

    View build() {
        a.setScreen(this);

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);

        LinearLayout header = Ui.row(a);
        Ui.pad(header, a, 20, 20, 20, 8);
        header.addView(Ui.bold(a, "Friends", 24f, Ui.TEXT),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView refresh = Ui.text(a, "Refresh", 13f, Ui.ACCENT);
        refresh.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(refresh, a);
        refresh.setPadding(Ui.dp(a, 10), Ui.dp(a, 6), 0, Ui.dp(a, 6));
        refresh.setContentDescription("Refresh friends");
        refresh.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                load();
            }
        });
        header.addView(refresh);
        root.addView(header);

        ScrollView scroll = new ScrollView(a);
        body = Ui.col(a);
        Ui.pad(body, a, 16, 6, 16, 24);
        scroll.addView(body, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        buildAddBox();
        buildTabs();
        contentHost.addView(Ui.text(a, "Loading…", 14f, Ui.MUTED));

        JSONObject cached = DataCache.object(a.session, "friends");
        if (cached != null) {
            render(cached.optJSONArray("friends"), cached.optJSONArray("pending"),
                    cached.optJSONArray("sent"), cached.optJSONArray("blocked"));
        }
        load();

        poll = new Runnable() {
            public void run() {
                if (stopped) return;
                load();
                a.handler().postDelayed(poll, 15000);
            }
        };
        a.handler().postDelayed(poll, 15000);

        return root;
    }

    private void buildAddBox() {
        LinearLayout box = Ui.col(a);
        box.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
        Ui.pad(box, a, 12, 12, 12, 12);
        body.addView(box);

        box.addView(Ui.bold(a, "Add a friend", 14f, Ui.TEXT));

        LinearLayout row = Ui.row(a);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowParams.topMargin = Ui.dp(a, 8);
        box.addView(row, rowParams);

        handle = Ui.input(a, "username");
        handle.setSingleLine(true);
        handle.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(Editable s) {
                if (pendingSearch != null) a.handler().removeCallbacks(pendingSearch);
                final String q = s == null ? "" : s.toString().trim();
                if (q.length() < 2) {
                    searchSeq += 1;
                    if (searchResults != null) searchResults.removeAllViews();
                    return;
                }
                pendingSearch = new Runnable() {
                    public void run() {
                        if (!stopped) search();
                    }
                };
                a.handler().postDelayed(pendingSearch, 350);
            }
        });
        row.addView(handle, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView add = Ui.button(a, "Add", Ui.ACCENT, Ui.ON_ACCENT);
        LinearLayout.LayoutParams addParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        addParams.leftMargin = Ui.dp(a, 8);
        row.addView(add, addParams);
        add.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                requestByUsername();
            }
        });

        TextView find = Ui.text(a, "Search people", 13f, Ui.ACCENT);
        find.setGravity(Gravity.CENTER_VERTICAL);
        find.setMinHeight(Ui.dp(a, 48));
        find.setClickable(true);
        find.setFocusable(true);
        find.setPadding(0, Ui.dp(a, 10), 0, Ui.dp(a, 4));
        find.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                search();
            }
        });
        box.addView(find);

        searchResults = Ui.col(a);
        LinearLayout.LayoutParams resultsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        resultsParams.topMargin = Ui.dp(a, 6);
        box.addView(searchResults, resultsParams);
    }

    private void requestByUsername() {
        String value = handle.getText().toString().trim();
        if (value.length() < 3) {
            a.toast("Enter a username (3+ characters).");
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("username", value);
        } catch (Exception ignored) { }

        a.api.exec("POST", "/api/friends/request", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                a.toast(response.optBoolean("autoAccepted", false)
                        ? "You're now friends." : "Friend request sent.");
                handle.setText("");
                searchResults.removeAllViews();
                load();
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void search() {
        String value = handle.getText().toString().trim();
        if (value.length() == 0) {
            a.toast("Type a username to search.");
            return;
        }
        final int seq = ++searchSeq;
        searchResults.removeAllViews();
        searchResults.addView(Ui.text(a, "Searching…", 13f, Ui.MUTED));

        a.api.exec("GET", "/api/users/search?q=" + encode(value), null, null, new Api.Done() {
            public void ok(JSONObject response) {
                if (stopped || seq != searchSeq) return;
                renderSearch(response.optJSONArray("users"));
            }

            public void fail(String message, int status) {
                if (stopped || seq != searchSeq) return;
                searchResults.removeAllViews();
                searchResults.addView(Ui.text(a, message, 13f, Ui.DANGER));
            }
        });
    }

    private void renderSearch(JSONArray users) {
        searchResults.removeAllViews();
        if (users == null || users.length() == 0) {
            searchResults.addView(Ui.text(a, "No accounts match that username.", 13f, Ui.MUTED));
            return;
        }
        for (int i = 0; i < users.length(); i += 1) {
            final JSONObject user = users.optJSONObject(i);
            if (user == null) continue;
            final String uid = user.optString("id", "");
            final String name = Ui.nameOf(user);
            LinearLayout row = Ui.row(a);
            Ui.pad(row, a, 0, 6, 0, 6);

            row.addView(Ui.avatarView(a, a.session, name, user.optString("avatarUrl", ""), 30));

            LinearLayout column = Ui.col(a);
            LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            columnParams.leftMargin = Ui.dp(a, 10);
            row.addView(column, columnParams);
            column.addView(Ui.text(a, name, 14f, Ui.TEXT));
            column.addView(Ui.text(a, "@" + user.optString("username", ""), 12f, Ui.MUTED));
            row.setClickable(true);
            row.setFocusable(true);
            row.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    ProfileDialog.show(a, uid, name);
                }
            });

            TextView add = Ui.button(a, "Request", Ui.FIELD, Ui.TEXT);
            add.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    sendRequestTo(uid, name);
                }
            });
            row.addView(add);

            searchResults.addView(row);
        }
    }

    private void sendRequestTo(String accountId, String name) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("accountId", accountId);
        } catch (Exception ignored) { }

        a.api.exec("POST", "/api/friends/request", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                a.toast(response.optBoolean("autoAccepted", false)
                        ? "You're now friends." : "Friend request sent.");
                load();
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void load() {
        if (loading || stopped) return;
        loading = true;
        final String account = a.session.userId;
        a.api.exec("GET", "/api/friends", null, null, new Api.Done() {
            public void ok(JSONObject response) {
                loading = false;
                if (stopped || !account.equals(a.session.userId)) return;
                DataCache.putObject(a.session, "friends", response);
                render(response.optJSONArray("friends"), response.optJSONArray("pending"),
                        response.optJSONArray("sent"), response.optJSONArray("blocked"));
            }

            public void fail(String message, int status) {
                loading = false;
                a.toast(message);
            }
        });
        a.api.exec("GET", "/api/prefs/friends", null, null, new Api.Done() {
            public void ok(JSONObject response) {
                if (stopped || !account.equals(a.session.userId)) return;
                Session.syncFriendPrefs(a, response.optJSONObject("friends"));
            }
            public void fail(String message, int status) { }
        });
    }

    private void buildTabs() {
        tabsHost = Ui.row(a);
        LinearLayout.LayoutParams tabsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tabsParams.topMargin = Ui.dp(a, 14);
        body.addView(tabsHost, tabsParams);

        contentHost = Ui.col(a);
        LinearLayout.LayoutParams contentParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        contentParams.topMargin = Ui.dp(a, 8);
        body.addView(contentHost, contentParams);
        paintTabs();
    }

    private void render(JSONArray friends, JSONArray pending, JSONArray sent, JSONArray blocked) {
        if (stopped) return;
        this.friends = friends;
        this.pending = pending;
        this.sent = sent;
        this.blocked = blocked;
        a.setTabBadge("friends", pending == null ? 0 : pending.length());
        paintTabs();
        renderTab();
    }

    /** All / Pending / Sent / Blocked, the same four views the web client shows. */
    private void paintTabs() {
        if (tabsHost == null) return;
        tabsHost.removeAllViews();
        final String[][] items = {
                {"all", "All"},
                {"pending", "Pending"},
                {"sent", "Sent"},
                {"blocked", "Blocked"},
        };
        for (int i = 0; i < items.length; i += 1) {
            final String key = items[i][0];
            boolean active = key.equals(tab);
            int count = tabCount(key);
            String label = items[i][1] + (count > 0 ? " " + count : "");
            TextView cell = Ui.bold(a, label, 12f, active ? Ui.ACCENT : Ui.MUTED);
            cell.setGravity(Gravity.CENTER);
            cell.setMinimumHeight(Ui.dp(a, 48));
            cell.setMaxLines(2);
            cell.setPadding(Ui.dp(a, 4), Ui.dp(a, 8), Ui.dp(a, 4), Ui.dp(a, 8));
            cell.setBackground(Ui.round(active ? Ui.FIELD : Ui.PANEL, Ui.dp(a, 10)));
            cell.setClickable(true);
            cell.setFocusable(true);
            cell.setSelected(active);
            cell.setContentDescription((active ? "Selected, " : "") + items[i][1]
                    + " friends tab, " + count + (count == 1 ? " item" : " items"));
            cell.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    tab = key;
                    paintTabs();
                    renderTab();
                }
            });
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            params.leftMargin = Ui.dp(a, i == 0 ? 0 : 3);
            params.rightMargin = Ui.dp(a, i == items.length - 1 ? 0 : 3);
            tabsHost.addView(cell, params);
        }
    }

    private int tabCount(String key) {
        if ("pending".equals(key)) return pending == null ? 0 : pending.length();
        if ("sent".equals(key)) return sent == null ? 0 : sent.length();
        if ("blocked".equals(key)) return blocked == null ? 0 : blocked.length();
        return friends == null ? 0 : friends.length();
    }

    private void renderTab() {
        if (contentHost == null) return;
        contentHost.removeAllViews();

        if ("pending".equals(tab)) {
            if (pending == null || pending.length() == 0) {
                contentHost.addView(emptyNote("No pending requests."));
                return;
            }
            for (int i = 0; i < pending.length(); i += 1) {
                JSONObject request = pending.optJSONObject(i);
                if (request != null) contentHost.addView(requestRow(request));
            }
            return;
        }

        if ("sent".equals(tab)) {
            if (sent == null || sent.length() == 0) {
                contentHost.addView(emptyNote("No sent requests."));
                return;
            }
            for (int i = 0; i < sent.length(); i += 1) {
                JSONObject request = sent.optJSONObject(i);
                if (request != null) contentHost.addView(sentRow(request));
            }
            return;
        }

        if ("blocked".equals(tab)) {
            if (blocked == null || blocked.length() == 0) {
                contentHost.addView(emptyNote("No blocked users."));
                return;
            }
            for (int i = 0; i < blocked.length(); i += 1) {
                JSONObject user = blocked.optJSONObject(i);
                if (user != null) contentHost.addView(blockedRow(user));
            }
            return;
        }

        if (friends == null || friends.length() == 0) {
            contentHost.addView(emptyNote("No friends yet. Add someone by username above."));
            return;
        }
        for (int i = 0; i < friends.length(); i += 1) {
            JSONObject friend = friends.optJSONObject(i);
            if (friend != null) contentHost.addView(friendRow(friend));
        }
    }

    private TextView emptyNote(String text) {
        TextView note = Ui.text(a, text, 13.5f, Ui.MUTED);
        note.setPadding(0, Ui.dp(a, 12), 0, Ui.dp(a, 10));
        return note;
    }

    private View requestRow(JSONObject request) {
        final int requestId = request.optInt("requestId", 0);
        JSONObject from = request.optJSONObject("from");
        String name = Ui.nameOf(from);

        LinearLayout row = Ui.row(a);
        row.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
        Ui.pad(row, a, 12, 10, 12, 10);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 6);
        row.setLayoutParams(params);

        row.addView(Ui.avatarView(a, a.session, name,
                from == null ? "" : from.optString("avatarUrl", ""), 34));

        LinearLayout column = Ui.col(a);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.leftMargin = Ui.dp(a, 10);
        row.addView(column, columnParams);
        column.addView(Ui.text(a, name, 14f, Ui.TEXT));
        column.addView(Ui.text(a, "wants to be friends", 11.5f, Ui.MUTED));

        TextView accept = Ui.button(a, "Accept", Ui.OK, Ui.ON_ACCENT);
        accept.setContentDescription("Accept friend request from " + name);
        accept.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                answer(requestId, "accept");
            }
        });
        row.addView(accept);

        TextView decline = Ui.button(a, "×", Ui.FIELD, Ui.DANGER);
        Ui.minTouchTarget(decline, a);
        decline.setContentDescription("Decline friend request from " + name);
        LinearLayout.LayoutParams declineParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        declineParams.leftMargin = Ui.dp(a, 6);
        row.addView(decline, declineParams);
        decline.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                answer(requestId, "reject");
            }
        });

        return row;
    }

    private View sentRow(JSONObject request) {
        final int requestId = request.optInt("requestId", 0);
        JSONObject to = request.optJSONObject("to");
        String name = Ui.nameOf(to);

        LinearLayout row = Ui.row(a);
        row.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
        Ui.pad(row, a, 12, 10, 12, 10);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 6);
        row.setLayoutParams(params);

        row.addView(Ui.avatarView(a, a.session, name,
                to == null ? "" : to.optString("avatarUrl", ""), 34));

        LinearLayout column = Ui.col(a);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.leftMargin = Ui.dp(a, 10);
        row.addView(column, columnParams);
        column.addView(Ui.text(a, name, 14f, Ui.TEXT));
        String handle = to == null ? "" : to.optString("username", "");
        column.addView(Ui.text(a,
                (handle.length() > 0 ? "@" + handle + " · " : "") + "Pending",
                11.5f, Ui.MUTED));

        TextView cancel = Ui.button(a, "Cancel", Ui.FIELD, Ui.DANGER);
        cancel.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                cancelRequest(requestId);
            }
        });
        row.addView(cancel);
        return row;
    }

    private void cancelRequest(int requestId) {
        a.api.exec("POST", "/api/friends/requests/" + requestId + "/cancel", new JSONObject(),
                null, new Api.Done() {
                    public void ok(JSONObject response) {
                        a.toast("Request cancelled.");
                        load();
                    }

                    public void fail(String message, int status) {
                        a.toast(message);
                    }
                });
    }

    private void answer(int requestId, String action) {
        a.api.exec("POST", "/api/friends/requests/" + requestId + "/" + action, new JSONObject(),
                null, new Api.Done() {
                    public void ok(JSONObject response) {
                        a.toast("accept".equals(action) ? "Friend added." : "Request declined.");
                        load();
                    }

                    public void fail(String message, int status) {
                        a.toast(message);
                    }
                });
    }

    private View friendRow(JSONObject friend) {
        final String accountId = friend.optString("id", "");
        final String name = Ui.nameOf(friend);
        String username = friend.optString("username", "");

        LinearLayout row = Ui.row(a);
        row.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
        Ui.pad(row, a, 12, 10, 12, 10);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 6);
        row.setLayoutParams(params);

        row.addView(Ui.avatarView(a, a.session, name, friend.optString("avatarUrl", ""), 34));

        LinearLayout column = Ui.col(a);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.leftMargin = Ui.dp(a, 10);
        row.addView(column, columnParams);
        column.addView(Ui.text(a, name, 14f, Ui.TEXT));
        String status = friend.optString("status", "offline");
        String presence = Ui.presenceLine(status, friend.optLong("lastSeenAt", 0L));
        column.addView(Ui.text(a,
                username.length() > 0 ? "@" + username + " · " + presence : presence,
                11.5f, "online".equals(status) ? Ui.OK : Ui.MUTED));

        TextView message = Ui.button(a, "Message", Ui.FIELD, Ui.TEXT);
        message.setContentDescription("Message " + name);
        message.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openConversation(accountId, name);
            }
        });
        row.addView(message);

        TextView more = Ui.text(a, "⋯", 18f, Ui.MUTED);
        more.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(more, a);
        more.setPadding(Ui.dp(a, 10), Ui.dp(a, 6), Ui.dp(a, 4), Ui.dp(a, 6));
        more.setContentDescription("Actions for " + name);
        more.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                friendActions(accountId, name);
            }
        });
        row.addView(more);

        row.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                ProfileDialog.show(a, accountId, name);
            }
        });

        row.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View view) {
                friendNotifications(accountId, name);
                return true;
            }
        });

        return row;
    }

    /** The web friend/ profile menu: profile, message, notifications, remove, block. */
    private void friendActions(final String accountId, final String name) {
        java.util.ArrayList<Menus.Item> items = new java.util.ArrayList<Menus.Item>();
        items.add(Menus.item("👤", "View profile", new Runnable() {
            public void run() { ProfileDialog.show(a, accountId, name); }
        }));
        items.add(Menus.item("✉", "Send message", new Runnable() {
            public void run() { openConversation(accountId, name); }
        }));
        items.add(Menus.item("🔔", "Notifications", new Runnable() {
            public void run() { friendNotifications(accountId, name); }
        }));
        items.add(Menus.danger("−", "Remove friend", new Runnable() {
            public void run() { removeFriend(accountId, name); }
        }));
        items.add(Menus.danger("⛔", "Block user", new Runnable() {
            public void run() { blockUser(accountId, name); }
        }));
        Menus.show(a, name, "Friend", items.toArray(new Menus.Item[0]));
    }

    private void removeFriend(final String accountId, String name) {
        new AlertDialog.Builder(a)
                .setTitle("Remove " + name + "?")
                .setMessage("You can add them again later.")
                .setPositiveButton("Remove", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.api.exec("DELETE", "/api/friends/" + encode(accountId), null, null,
                                new Api.Done() {
                                    public void ok(JSONObject response) {
                                        a.toast("Friend removed.");
                                        load();
                                    }
                                    public void fail(String message, int status) { a.toast(message); }
                                });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void blockUser(final String accountId, String name) {
        new AlertDialog.Builder(a)
                .setTitle("Block " + name + "?")
                .setMessage("They won't be able to message or add you.")
                .setPositiveButton("Block", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        JSONObject payload = new JSONObject();
                        try { payload.put("accountId", accountId); } catch (Exception ignored) { }
                        a.api.exec("POST", "/api/blocks", payload, null, new Api.Done() {
                            public void ok(JSONObject response) {
                                a.toast("User blocked.");
                                tab = "blocked";
                                load();
                            }
                            public void fail(String message, int status) { a.toast(message); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private View blockedRow(JSONObject user) {
        final String accountId = user.optString("id", "");
        final String name = Ui.nameOf(user);
        String username = user.optString("username", "");

        LinearLayout row = Ui.row(a);
        row.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
        Ui.pad(row, a, 12, 10, 12, 10);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 6);
        row.setLayoutParams(params);

        row.addView(Ui.avatarView(a, a.session, name, user.optString("avatarUrl", ""), 34));

        LinearLayout column = Ui.col(a);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.leftMargin = Ui.dp(a, 10);
        row.addView(column, columnParams);
        column.addView(Ui.text(a, name, 14f, Ui.TEXT));
        column.addView(Ui.text(a, username.length() > 0 ? "@" + username + " · Blocked" : "Blocked",
                11.5f, Ui.MUTED));

        TextView unblock = Ui.button(a, "Unblock", Ui.FIELD, Ui.TEXT);
        unblock.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                unblockUser(accountId, name);
            }
        });
        row.addView(unblock);
        return row;
    }

    private void unblockUser(final String accountId, String name) {
        new AlertDialog.Builder(a)
                .setTitle("Unblock " + name + "?")
                .setPositiveButton("Unblock", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.api.exec("DELETE", "/api/blocks/" + encode(accountId), null, null,
                                new Api.Done() {
                                    public void ok(JSONObject response) {
                                        a.toast("User unblocked.");
                                        load();
                                    }
                                    public void fail(String message, int status) { a.toast(message); }
                                });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /** Per-friend badge and sound, independent of every other friend. */
    private void friendNotifications(final String accountId, String name) {
        final String[] labels = {"Notification badge", "Notification sound"};
        final boolean[] checked = {
                Session.friendBadge(a, accountId),
                Session.friendSound(a, accountId),
        };
        new AlertDialog.Builder(a)
                .setTitle(name)
                .setMultiChoiceItems(labels, checked, new DialogInterface.OnMultiChoiceClickListener() {
                    public void onClick(DialogInterface dialog, int which, boolean on) {
                        checked[which] = on;
                    }
                })
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        Session.setFriendBadge(a, accountId, checked[0]);
                        Session.setFriendSound(a, accountId, checked[1]);
                        JSONObject prefs = new JSONObject();
                        try {
                            prefs.put("badge", checked[0]);
                            prefs.put("sound", checked[1]);
                        } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/prefs/friends/" + accountId, prefs, null, null);
                        a.toast("Notification settings saved for this friend.");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void openConversation(String accountId, final String name) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("accountId", accountId);
        } catch (Exception ignored) { }

        a.api.exec("POST", "/api/dms", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                int id = response.optInt("conversationId", 0);
                if (id > 0) a.openDm(id, name);
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private static String encode(String value) {
        try {
            return java.net.URLEncoder.encode(value, "UTF-8");
        } catch (Exception error) {
            return value;
        }
    }

    public void stop() {
        stopped = true;
        searchSeq += 1;
        if (poll != null) a.handler().removeCallbacks(poll);
        if (pendingSearch != null) a.handler().removeCallbacks(pendingSearch);
    }
}
