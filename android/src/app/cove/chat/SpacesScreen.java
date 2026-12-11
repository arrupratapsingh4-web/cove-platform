package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.CheckBox;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** The spaces you belong to, with create/join tucked behind the + button. */
final class SpacesScreen implements MainActivity.Screen {

    private final MainActivity a;
    private LinearLayout listHost;
    private LinearLayout formsHost;
    private LinearLayout createBox;
    private LinearLayout joinBox;
    private EditText newSpaceName;
    private EditText newSpaceYou;
    private EditText joinId;
    private EditText joinYou;
    private Runnable poll;
    private boolean stopped = false;
    private boolean loading = false;

    SpacesScreen(MainActivity activity) {
        this.a = activity;
    }

    View build() {
        a.setScreen(this);

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);

        LinearLayout header = Ui.row(a);
        Ui.pad(header, a, 20, 20, 16, 8);
        header.addView(Ui.bold(a, "Spaces", 24f, Ui.TEXT),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView plus = Ui.bold(a, "+", 26f, Ui.ACCENT);
        plus.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(plus, a);
        plus.setContentDescription("Create or join space");
        plus.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 12)));
        LinearLayout.LayoutParams plusParams = new LinearLayout.LayoutParams(
                Ui.dp(a, 48), Ui.dp(a, 48));
        header.addView(plus, plusParams);
        plus.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openAddMenu();
            }
        });
        root.addView(header);

        ScrollView scroll = new ScrollView(a);
        LinearLayout body = Ui.col(a);
        Ui.pad(body, a, 16, 4, 16, 24);
        scroll.addView(body, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        /* Hidden until the + menu asks for one of them. */
        formsHost = Ui.col(a);
        formsHost.setVisibility(View.GONE);
        body.addView(formsHost);
        buildForms();

        listHost = Ui.col(a);
        LinearLayout.LayoutParams listParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        listParams.topMargin = Ui.dp(a, 12);
        body.addView(listHost, listParams);
        listHost.addView(Ui.text(a, "Loading spaces…", 13.5f, Ui.MUTED));

        JSONArray cached = DataCache.array(a.session, "spaces");
        if (cached != null) render(cached);
        load();

        /* The list refreshes itself; there is no separate Refresh button. */
        poll = new Runnable() {
            public void run() {
                if (stopped) return;
                load();
                a.handler().postDelayed(poll, 10000);
            }
        };
        a.handler().postDelayed(poll, 10000);

        return root;
    }

    private void openAddMenu() {
        final String[] options = {"Create a Space", "Join a Space", "Refresh list", "Cancel"};
        new AlertDialog.Builder(a)
                .setTitle("Spaces")
                .setItems(options, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        if (which == 0) showForm(0);
                        else if (which == 1) showForm(1);
                        else if (which == 2) load();
                    }
                })
                .show();
    }

    private void showForm(int which) {
        formsHost.setVisibility(View.VISIBLE);
        createBox.setVisibility(which == 0 ? View.VISIBLE : View.GONE);
        joinBox.setVisibility(which == 1 ? View.VISIBLE : View.GONE);
        if (which == 0) newSpaceName.requestFocus();
        else joinId.requestFocus();
    }

    private void hideForms() {
        formsHost.setVisibility(View.GONE);
    }

    private void buildForms() {
        createBox = new LinearLayout(a);
        createBox.setOrientation(LinearLayout.VERTICAL);
        createBox.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
        Ui.pad(createBox, a, 12, 12, 12, 12);
        TextView createTitle = Ui.bold(a, "Create a space", 14f, Ui.TEXT);
        createTitle.setPadding(0, 0, 0, Ui.dp(a, 8));
        createBox.addView(createTitle);
        newSpaceName = Ui.input(a, "Space name");
        newSpaceName.setSingleLine(true);
        createBox.addView(newSpaceName, wide(0));
        newSpaceYou = Ui.input(a, "Your name in it (optional)");
        newSpaceYou.setSingleLine(true);
        createBox.addView(newSpaceYou, wide(8));
        TextView createButton = Ui.button(a, "Create space", Ui.ACCENT, Ui.ON_ACCENT);
        createBox.addView(createButton, wide(10));
        createButton.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                createSpace();
            }
        });
        TextView createCancel = Ui.text(a, "Cancel", 13f, Ui.MUTED);
        createCancel.setGravity(Gravity.CENTER);
        createCancel.setPadding(0, Ui.dp(a, 10), 0, 0);
        createCancel.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                hideForms();
            }
        });
        createBox.addView(createCancel);
        formsHost.addView(createBox);

        joinBox = new LinearLayout(a);
        joinBox.setOrientation(LinearLayout.VERTICAL);
        joinBox.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
        Ui.pad(joinBox, a, 12, 12, 12, 12);
        TextView joinTitle = Ui.bold(a, "Join with a space ID", 14f, Ui.TEXT);
        joinTitle.setPadding(0, 0, 0, Ui.dp(a, 8));
        joinBox.addView(joinTitle);
        joinId = Ui.input(a, "space-id");
        joinId.setSingleLine(true);
        joinBox.addView(joinId, wide(0));
        joinYou = Ui.input(a, "Your name in it");
        joinYou.setSingleLine(true);
        joinBox.addView(joinYou, wide(8));
        TextView joinButton = Ui.button(a, "Join space", Ui.FIELD, Ui.TEXT);
        joinBox.addView(joinButton, wide(10));
        joinButton.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                joinSpace();
            }
        });
        TextView joinCancel = Ui.text(a, "Cancel", 13f, Ui.MUTED);
        joinCancel.setGravity(Gravity.CENTER);
        joinCancel.setPadding(0, Ui.dp(a, 10), 0, 0);
        joinCancel.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                hideForms();
            }
        });
        joinBox.addView(joinCancel);

        LinearLayout.LayoutParams joinParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        joinParams.topMargin = Ui.dp(a, 8);
        formsHost.addView(joinBox, joinParams);
        joinBox.setVisibility(View.GONE);
    }

    private LinearLayout.LayoutParams wide(int topDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = Ui.dp(a, topDp);
        return params;
    }

    private void createSpace() {
        String name = newSpaceName.getText().toString().trim();
        String you = newSpaceYou.getText().toString().trim();
        if (name.length() < 2) {
            a.toast("Give the space a name (2+ characters).");
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("spaceName", name);
            if (you.length() > 0) payload.put("name", you);
        } catch (Exception ignored) { }

        a.api.exec("POST", "/api/spaces", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                JSONObject space = response.optJSONObject("space");
                newSpaceName.setText("");
                newSpaceYou.setText("");
                hideForms();
                load();
                if (space != null) a.openSpace(space.optString("id", ""), space.optString("name", "Space"));
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void joinSpace() {
        String raw = joinId.getText().toString().trim();
        int slashIdx = raw.indexOf("/s/");
        if (slashIdx >= 0) raw = raw.substring(slashIdx + 3);
        int qIdx = raw.indexOf('?');
        if (qIdx >= 0) raw = raw.substring(0, qIdx);
        String key = raw.replaceAll("^/+|/+$", "").trim();
        String you = joinYou.getText().toString().trim();
        if (key.length() == 0) {
            a.toast("Enter a space ID or invite link.");
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("space", key);
            if (you.length() > 0) payload.put("name", you);
        } catch (Exception ignored) { }

        a.api.exec("POST", "/api/join", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                JSONObject space = response.optJSONObject("space");
                joinId.setText("");
                joinYou.setText("");
                hideForms();
                load();
                if (space != null) a.openSpace(space.optString("id", ""), space.optString("name", "Space"));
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
        a.api.exec("GET", "/api/prefs/spaces", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                if (!stopped && account.equals(a.session.userId)) {
                    Session.syncSpacePrefs(a, body.optJSONObject("spaces"));
                }
            }
            public void fail(String message, int status) { }
        });
        a.api.exec("GET", "/api/spaces/mine", null, null, new Api.Done() {
            public void ok(JSONObject response) {
                loading = false;
                if (stopped || !account.equals(a.session.userId)) return;
                JSONArray spaces = response.optJSONArray("spaces");
                DataCache.putArray(a.session, "spaces", spaces);
                render(spaces);
            }

            public void fail(String message, int status) {
                loading = false;
                if (listHost.getChildCount() == 0) {
                    listHost.addView(Ui.text(a, message, 13.5f, Ui.MUTED));
                }
            }
        });
    }

    private void render(JSONArray spaces) {
        if (stopped) return;
        listHost.removeAllViews();
        if (spaces == null || spaces.length() == 0) {
            TextView note = Ui.text(a, "You're not in a space yet.\nTap + to create one or join with an ID.",
                    13.5f, Ui.MUTED);
            note.setPadding(0, Ui.dp(a, 16), 0, 0);
            listHost.addView(note);
            return;
        }
        java.util.List<JSONObject> pinned = new java.util.ArrayList<JSONObject>();
        java.util.List<JSONObject> rest = new java.util.ArrayList<JSONObject>();
        int totalUnread = 0;
        for (int i = 0; i < spaces.length(); i += 1) {
            JSONObject space = spaces.optJSONObject(i);
            if (space == null) continue;
            if (Session.spaceBadgeEnabled(a, space.optString("id", ""))) {
                totalUnread += space.optInt("unread", 0);
            }
            if (space.optBoolean("pinned", false)) pinned.add(space);
            else rest.add(space);
        }
        a.setTabBadge("spaces", totalUnread);
        if (!pinned.isEmpty()) {
            TextView sec = Ui.bold(a, "PINNED", 11.5f, Ui.MUTED);
            sec.setPadding(0, Ui.dp(a, 4), 0, Ui.dp(a, 6));
            listHost.addView(sec);
            for (int i = 0; i < pinned.size(); i += 1) {
                listHost.addView(row(pinned.get(i), pinned, i));
            }
            if (!rest.isEmpty()) {
                TextView allSec = Ui.bold(a, "ALL SPACES", 11.5f, Ui.MUTED);
                allSec.setPadding(0, Ui.dp(a, 12), 0, Ui.dp(a, 6));
                listHost.addView(allSec);
            }
        }
        for (JSONObject space : rest) {
            listHost.addView(row(space, pinned, -1));
        }
    }

    private View row(final JSONObject space, final java.util.List<JSONObject> pinnedList, final int pinnedIdx) {
        final String slug = space.optString("id", "");
        final String name = space.optString("name", "Space");
        final String iconUrl = space.optString("iconUrl", "");
        int members = space.optInt("members", 0);
        String role = space.optString("role", "member");
        String roleLabel = "owner".equals(role) ? "Owner" : "admin".equals(role) ? "Admin" : "Member";
        final boolean isPinned = space.optBoolean("pinned", false);

        LinearLayout row = Ui.row(a);
        row.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 14)));
        Ui.pad(row, a, 12, 11, 12, 11);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 8);
        row.setLayoutParams(params);
        row.setClickable(true);
        row.setFocusable(true);
        row.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.openSpace(slug, name);
            }
        });
        row.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View view) {
                openRowActions(space, pinnedList, pinnedIdx);
                return true;
            }
        });

        View icon = Ui.spaceAvatarView(a, a.session, name, iconUrl, 58);
        if (iconUrl.length() > 0) {
            icon.setClickable(true);
            icon.setFocusable(true);
            icon.setContentDescription("View " + name + " icon");
            icon.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) { Ui.showPicture(a, name, iconUrl); }
            });
        } else {
            icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        }
        row.addView(icon);

        LinearLayout column = Ui.col(a);
        LinearLayout.LayoutParams columnParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        columnParams.leftMargin = Ui.dp(a, 12);
        row.addView(column, columnParams);
        column.addView(Ui.bold(a, (isPinned ? "📌 " : "") + name, 15f, Ui.TEXT));
        String meta = members + (members == 1 ? " member" : " members") + " · " + roleLabel;
        column.addView(Ui.text(a, meta, 12f, Ui.MUTED));

        int unread = space.optInt("unread", 0);
        if (unread > 0 && Session.spaceBadgeEnabled(a, slug)) {
            TextView badge = Ui.bold(a, unread > 99 ? "99+" : String.valueOf(unread), 11f, Ui.ON_ACCENT);
            badge.setGravity(Gravity.CENTER);
            badge.setBackground(Ui.round(Ui.ACCENT, Ui.dp(a, 10)));
            badge.setPadding(Ui.dp(a, 7), Ui.dp(a, 2), Ui.dp(a, 7), Ui.dp(a, 2));
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            bp.rightMargin = Ui.dp(a, 6);
            row.addView(badge, bp);
        }

        TextView more = Ui.text(a, "⋯", 18f, Ui.MUTED);
        more.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(more, a);
        more.setContentDescription("Options for " + name);
        more.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openRowActions(space, pinnedList, pinnedIdx);
            }
        });
        row.addView(more);

        row.setContentDescription(name + ", " + meta + (isPinned ? ", pinned" : "")
                + (unread > 0 ? ", " + unread + " unread" : ""));
        return row;
    }

    private void openRowActions(JSONObject space, final java.util.List<JSONObject> pinnedList, final int pinnedIdx) {
        final String slug = space.optString("id", "");
        final String name = space.optString("name", "Space");
        final boolean isPinned = space.optBoolean("pinned", false);
        java.util.ArrayList<Menus.Item> items = new java.util.ArrayList<Menus.Item>();
        items.add(Menus.item("📌", isPinned ? "Unpin space" : "Pin space", new Runnable() {
            public void run() {
                JSONObject p = new JSONObject();
                try { p.put("pinned", !isPinned); } catch (Exception ignored) { }
                a.api.exec("POST", "/api/spaces/" + slug + "/pin", p, null, new Api.Done() {
                    public void ok(JSONObject body) { load(); }
                    public void fail(String message, int status) { a.toast(message); }
                });
            }
        }));
        if (isPinned && pinnedIdx > 0) {
            items.add(Menus.item("↑", "Move pinned up", new Runnable() {
                public void run() { reorderPin(pinnedList, pinnedIdx, pinnedIdx - 1); }
            }));
        }
        if (isPinned && pinnedIdx >= 0 && pinnedIdx < pinnedList.size() - 1) {
            items.add(Menus.item("↓", "Move pinned down", new Runnable() {
                public void run() { reorderPin(pinnedList, pinnedIdx, pinnedIdx + 1); }
            }));
        }
        items.add(Menus.item("🔔", "Notifications", new Runnable() {
            public void run() { editSpaceNotifications(slug, name); }
        }));
        Menus.show(a, name, "Space actions", items.toArray(new Menus.Item[0]));
    }

    private void reorderPin(java.util.List<JSONObject> pinned, int from, int to) {
        java.util.ArrayList<String> order = new java.util.ArrayList<String>();
        for (JSONObject s : pinned) order.add(s.optString("id", ""));
        String moved = order.remove(from);
        order.add(to, moved);
        JSONArray arr = new JSONArray(order);
        JSONObject payload = new JSONObject();
        try { payload.put("order", arr); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/spaces/pins/order", payload, null, new Api.Done() {
            public void ok(JSONObject body) { load(); }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void editSpaceNotifications(final String slug, String name) {
        final boolean badge = Session.spaceBadgeEnabled(a, slug);
        final boolean sound = Session.spaceSoundEnabled(a, slug);
        final boolean[] selected = {badge, sound};
        new AlertDialog.Builder(a)
                .setTitle("Notifications · " + name)
                .setMultiChoiceItems(
                        new String[]{"Notification badge", "Notification sound"},
                        new boolean[]{badge, sound},
                        new DialogInterface.OnMultiChoiceClickListener() {
                            public void onClick(DialogInterface d, int which, boolean checked) {
                                selected[which] = checked;
                            }
                        })
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int which) {
                        Session.setSpaceBadge(a, slug, selected[0]);
                        Session.setSpaceSound(a, slug, selected[1]);
                        Session.setSpaceNotification(a, slug, selected[0] || selected[1]);
                        JSONObject p = new JSONObject();
                        try {
                            p.put("badge", selected[0]);
                            p.put("sound", selected[1]);
                        } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/prefs/spaces/" + slug, p, null, new Api.Done() {
                            public void ok(JSONObject body) {
                                a.toast("Notification settings saved.");
                                load();
                            }
                            public void fail(String message, int status) { a.toast(message); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    public void stop() {
        stopped = true;
        if (poll != null) a.handler().removeCallbacks(poll);
    }
}
