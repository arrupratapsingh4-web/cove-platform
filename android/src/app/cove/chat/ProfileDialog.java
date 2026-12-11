package app.cove.chat;

import android.app.AlertDialog;
import android.app.Dialog;
import android.content.DialogInterface;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.text.method.LinkMovementMethod;
import android.text.util.Linkify;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Public profile card. It only renders fields the Worker returned, so privacy
 * visibility rules stay server-side. A cached card paints immediately and the
 * live response replaces it without a second dialog.
 */
final class ProfileDialog {

    private ProfileDialog() { }

    static void show(final MainActivity a, final String accountId, String fallbackName) {
        if (accountId == null || accountId.length() < 20) {
            a.toast("This member isn't linked to a Cove account.");
            return;
        }

        final Dialog dialog = new Dialog(a);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout card = Ui.col(a);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 20)));
        Ui.pad(card, a, 16, 14, 16, 18);

        final ImageView bannerView = new ImageView(a);
        bannerView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        bannerView.setBackgroundColor(Ui.FIELD);
        bannerView.setVisibility(View.GONE);
        LinearLayout.LayoutParams bannerParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 110));
        bannerParams.bottomMargin = Ui.dp(a, 12);
        card.addView(bannerView, bannerParams);

        LinearLayout top = Ui.row(a);
        card.addView(top);
        final FrameLayout avatarHost = new FrameLayout(a);
        avatarHost.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(a, 64), Ui.dp(a, 64)));
        top.addView(avatarHost);

        LinearLayout identity = Ui.col(a);
        LinearLayout.LayoutParams identityParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        identityParams.leftMargin = Ui.dp(a, 12);
        top.addView(identity, identityParams);
        final TextView name = Ui.bold(a, Ui.cleanName(fallbackName, "Profile"), 19f, Ui.TEXT);
        identity.addView(name);
        final TextView handle = Ui.text(a, "", 12.5f, Ui.MUTED);
        handle.setPadding(0, Ui.dp(a, 2), 0, 0);
        identity.addView(handle);
        final TextView status = Ui.text(a, "", 12f, Ui.MUTED);
        status.setPadding(0, Ui.dp(a, 3), 0, 0);
        identity.addView(status);

        TextView close = Ui.text(a, "✕", 17f, Ui.MUTED);
        close.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(close, a);
        close.setPadding(Ui.dp(a, 10), Ui.dp(a, 4), Ui.dp(a, 4), Ui.dp(a, 10));
        close.setContentDescription("Close profile");
        close.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { dialog.dismiss(); }
        });
        top.addView(close);

        final LinearLayout details = Ui.col(a);
        LinearLayout.LayoutParams detailsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        detailsParams.topMargin = Ui.dp(a, 14);
        card.addView(details, detailsParams);

        final LinearLayout actions = Ui.row(a);
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionParams.topMargin = Ui.dp(a, 16);
        card.addView(actions, actionParams);

        final String cachedKey = accountId;
        final JSONObject cached = DataCache.profile(a.session, accountId);

        final Runnable paint = new Runnable() {
            public void run() { }
        };

        dialog.setContentView(new ScrollView(a) {{
            addView(card, new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }});
        dialog.setCanceledOnTouchOutside(true);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.dimAmount = 0.6f;
            window.setAttributes(attrs);
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            window.setGravity(Gravity.CENTER);
        }
        dialog.show();
        Window shown = dialog.getWindow();
        if (shown != null) {
            int width = (int) (a.getResources().getDisplayMetrics().widthPixels * 0.92f);
            shown.setLayout(width, ViewGroup.LayoutParams.WRAP_CONTENT);
            shown.setGravity(Gravity.CENTER);
        }

        final ProfileRender render = new ProfileRender(a, bannerView, avatarHost, name, handle, status,
                details, actions, dialog);

        if (cached != null) render.apply(cached);

        a.api.exec("GET", "/api/users/" + accountId + "/profile", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                JSONObject profile = body.optJSONObject("profile");
                if (profile == null || !dialog.isShowing()) return;
                DataCache.putProfile(a.session, cachedKey, profile);
                render.apply(profile);
            }

            public void fail(String message, int status) {
                if (cached == null && dialog.isShowing()) {
                    a.toast(message);
                    dialog.dismiss();
                }
            }
        });
    }

    private static final class ProfileRender {
        private final MainActivity a;
        private final ImageView bannerView;
        private final FrameLayout avatarHost;
        private final TextView name;
        private final TextView handle;
        private final TextView status;
        private final LinearLayout details;
        private final LinearLayout actions;
        private final Dialog dialog;

        ProfileRender(MainActivity a, ImageView bannerView, FrameLayout avatarHost, TextView name,
                      TextView handle, TextView status, LinearLayout details, LinearLayout actions,
                      Dialog dialog) {
            this.a = a;
            this.bannerView = bannerView;
            this.avatarHost = avatarHost;
            this.name = name;
            this.handle = handle;
            this.status = status;
            this.details = details;
            this.actions = actions;
            this.dialog = dialog;
        }

        void apply(final JSONObject profile) {
            String bannerUrl = profile.optString("bannerUrl", "");
            if (bannerUrl.length() > 0) {
                bannerView.setVisibility(View.VISIBLE);
                Ui.loadImage(bannerView, Ui.absolute(a.session, bannerUrl), Ui.mediaHref(a.session, bannerUrl));
            } else {
                bannerView.setVisibility(View.GONE);
            }

            String display = Ui.cleanName(profile.optString("displayName", ""), "");
            String username = profile.optString("username", "");
            if (Ui.badName(username)) username = "";
            String shown = display.length() > 0 ? display : username;
            if (shown.length() == 0) shown = "Cove user";

            name.setText(shown);
            handle.setText(username.length() > 0 ? "@" + username : "");
            String state = profile.optString("status", "offline");
            String presence = Ui.presenceLine(state, profile.optLong("lastSeenAt", 0L));
            status.setText("online".equals(state) ? "● Online" : "○ " + Character.toUpperCase(presence.charAt(0)) + presence.substring(1));
            status.setTextColor("online".equals(state) ? Ui.OK : Ui.MUTED);

            avatarHost.removeAllViews();
            avatarHost.addView(Ui.avatarView(a, a.session, shown,
                    profile.optString("avatarUrl", ""), 64));

            details.removeAllViews();
            addField("Bio", profile.optString("bio", ""));
            addField("Pronouns", profile.optString("pronouns", ""));
            addField("Location", profile.optString("location", ""));
            addField("Interests", profile.optString("interests", ""));
            addField("Website", profile.optString("website", ""));
            String dob = profile.optString("dateOfBirth", "");
            if (dob.length() > 0) {
                addField("Birthday", dob);
            } else {
                JSONObject bday = profile.optJSONObject("birthday");
                if (bday != null) {
                    int month = bday.optInt("month", 0);
                    int year = bday.optInt("year", 0);
                    if (month >= 1 && month <= 12 && year > 0) {
                        String[] months = {"Jan", "Feb", "Mar", "Apr", "May", "Jun",
                                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
                        addField("Birthday", months[month - 1] + " " + year);
                    }
                }
            }
            long createdAt = profile.optLong("createdAt", 0L);
            if (createdAt > 0L) {
                String since = new java.text.SimpleDateFormat("MMM d, yyyy", java.util.Locale.US)
                        .format(new java.util.Date(createdAt));
                addField("Member since", since);
            }

            JSONArray spaces = profile.optJSONArray("mutualSpaces");
            if (spaces != null && spaces.length() > 0) {
                TextView stitle = Ui.bold(a, "SHARED SPACES", 10.5f, Ui.MUTED);
                stitle.setPadding(0, Ui.dp(a, 12), 0, Ui.dp(a, 4));
                details.addView(stitle);
                LinearLayout list = Ui.col(a);
                for (int i = 0; i < spaces.length(); i += 1) {
                    JSONObject space = spaces.optJSONObject(i);
                    if (space == null) continue;
                    String sname = space.optString("name", "Space");
                    LinearLayout row = Ui.row(a);
                    Ui.pad(row, a, 0, 3, 0, 3);
                    row.addView(Ui.spaceAvatarView(a, a.session, sname,
                            space.optString("avatarUrl", ""), 22));
                    TextView label = Ui.text(a, sname, 13.5f, Ui.TEXT);
                    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    lp.leftMargin = Ui.dp(a, 8);
                    row.addView(label, lp);
                    list.addView(row);
                }
                details.addView(list);
            }

            actions.removeAllViews();
            final String targetId = profile.optString("id", "");
            final boolean isSelf = profile.optBoolean("isSelf", false);
            if (!isSelf) {
                TextView message = Ui.button(a, "Message", Ui.ACCENT, Ui.ON_ACCENT);
                message.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        dialog.dismiss();
                        openDm(profile);
                    }
                });
                actions.addView(message);
            }
            String friendStatus = profile.optString("friendStatus", "none");
            if ("none".equals(friendStatus) && !isSelf) {
                TextView add = Ui.button(a, "Add friend", Ui.FIELD, Ui.TEXT);
                LinearLayout.LayoutParams addParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                addParams.leftMargin = Ui.dp(a, 8);
                actions.addView(add, addParams);
                add.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        requestFriend(targetId);
                    }
                });
            } else if ("incoming".equals(friendStatus) && !isSelf) {
                final int reqId = profile.optInt("friendRequestId", 0);
                TextView accept = Ui.button(a, "Accept friend", Ui.OK, Ui.ON_ACCENT);
                LinearLayout.LayoutParams accParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                accParams.leftMargin = Ui.dp(a, 8);
                actions.addView(accept, accParams);
                accept.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (reqId > 0) answerFriend(reqId, "accept");
                    }
                });
            } else if ("outgoing".equals(friendStatus)) {
                TextView sent = Ui.button(a, "Request sent", Ui.FIELD, Ui.MUTED);
                sent.setEnabled(false);
                LinearLayout.LayoutParams sentParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                sentParams.leftMargin = Ui.dp(a, 8);
                actions.addView(sent, sentParams);
            } else if ("friends".equals(friendStatus) && !isSelf) {
                TextView remove = Ui.button(a, "Remove", Ui.FIELD, Ui.DANGER);
                LinearLayout.LayoutParams remParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                remParams.leftMargin = Ui.dp(a, 8);
                actions.addView(remove, remParams);
                remove.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        removeFriend(targetId, name.getText().toString());
                    }
                });
            }

            if (!isSelf) {
                TextView block = Ui.button(a, "Block", Ui.FIELD, Ui.DANGER);
                LinearLayout.LayoutParams blkParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                blkParams.leftMargin = Ui.dp(a, 8);
                actions.addView(block, blkParams);
                block.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        blockUser(targetId, name.getText().toString());
                    }
                });
            }

            TextView close = Ui.button(a, "Close", Ui.FIELD, Ui.TEXT);
            LinearLayout.LayoutParams closeParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            closeParams.leftMargin = Ui.dp(a, 8);
            actions.addView(close, closeParams);
            close.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) { dialog.dismiss(); }
            });
        }

        private void addField(String label, String value) {
            if (value == null || value.trim().length() == 0) return;
            if (Ui.badName(value) && ("Website".equals(label) || "Location".equals(label))) return;
            TextView title = Ui.bold(a, label.toUpperCase(), 10.5f, Ui.MUTED);
            title.setPadding(0, Ui.dp(a, 12), 0, Ui.dp(a, 3));
            details.addView(title);
            TextView text = Ui.text(a, value, 14f, Ui.TEXT);
            if ("Website".equals(label)) {
                text.setAutoLinkMask(Linkify.WEB_URLS);
                text.setMovementMethod(LinkMovementMethod.getInstance());
            }
            details.addView(text);
        }

        private void openDm(JSONObject profile) {
            JSONObject payload = new JSONObject();
            try {
                payload.put("accountId", profile.optString("id", ""));
            } catch (Exception ignored) { }
            a.api.exec("POST", "/api/dms", payload, null, new Api.Done() {
                public void ok(JSONObject body) {
                    int id = body.optInt("conversationId", 0);
                    if (id > 0) a.openDm(id, name.getText().toString());
                    else if (body.optBoolean("requested", false)) a.toast("Message request sent.");
                }

                public void fail(String message, int status) { a.toast(message); }
            });
        }

        private void requestFriend(String accountId) {
            JSONObject payload = new JSONObject();
            try {
                payload.put("accountId", accountId);
            } catch (Exception ignored) { }
            a.api.exec("POST", "/api/friends/request", payload, null, new Api.Done() {
                public void ok(JSONObject body) {
                    a.toast(body.optBoolean("autoAccepted", false)
                            ? "You're now friends." : "Friend request sent.");
                    dialog.dismiss();
                }

                public void fail(String message, int status) { a.toast(message); }
            });
        }

        private void answerFriend(int reqId, String decision) {
            a.api.exec("POST", "/api/friends/requests/" + reqId + "/" + decision,
                    new JSONObject(), null, new Api.Done() {
                public void ok(JSONObject body) {
                    a.toast("accept".equals(decision) ? "Friend added." : "Request declined.");
                    dialog.dismiss();
                }
                public void fail(String message, int status) { a.toast(message); }
            });
        }

        private void removeFriend(final String accountId, String friendName) {
            new AlertDialog.Builder(a)
                    .setTitle("Remove " + friendName + "?")
                    .setPositiveButton("Remove", new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface d, int which) {
                            String enc = accountId;
                            try { enc = java.net.URLEncoder.encode(accountId, "UTF-8"); } catch (Exception ignored) { }
                            a.api.exec("DELETE", "/api/friends/" + enc, null, null, new Api.Done() {
                                public void ok(JSONObject body) {
                                    a.toast("Friend removed.");
                                    dialog.dismiss();
                                }
                                public void fail(String m, int s) { a.toast(m); }
                            });
                        }
                    })
                    .setNegativeButton("Cancel", null)
                    .show();
        }

        private void blockUser(final String accountId, String userName) {
            new AlertDialog.Builder(a)
                    .setTitle("Block " + userName + "?")
                    .setMessage("They won't be able to message or add you.")
                    .setPositiveButton("Block", new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface d, int which) {
                            JSONObject payload = new JSONObject();
                            try { payload.put("accountId", accountId); } catch (Exception ignored) { }
                            a.api.exec("POST", "/api/blocks", payload, null, new Api.Done() {
                                public void ok(JSONObject body) {
                                    a.toast("User blocked.");
                                    dialog.dismiss();
                                }
                                public void fail(String m, int s) { a.toast(m); }
                            });
                        }
                    })
                    .setNegativeButton("Cancel", null)
                    .show();
        }
    }
}
