package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

/** Your account, organised into profile, account, privacy and account switching. */
final class MeScreen implements MainActivity.Screen {

    private final MainActivity a;
    private final String[] privacyValues = {"everyone", "friends", "nobody"};
    private final String[] privacyLabels = {"Everyone", "Friends", "Nobody"};

    private LinearLayout avatarHost;
    private ImageView bannerView;
    private TextView removeBannerBtn;
    private TextView heading;
    private TextView handleLine;
    private TextView emailLine;
    private TextView serverRow;
    private LinearLayout spaceNotifHost;
    private EditText username;
    private TextView usernameNote;
    private EditText displayName;
    private EditText bio;
    private EditText pronouns;
    private EditText locationField;
    private EditText interests;
    private EditText website;
    private EditText dateOfBirth;
    private CheckBox dobExact;
    private EditText passwordNew;
    private EditText passwordAgain;
    private CheckBox notifMessages;
    private CheckBox notifRequests;
    private CheckBox notifAccepts;
    private CheckBox notifUnread;
    private CheckBox sound;
    private CheckBox dndEnabled;
    private EditText dndStart;
    private EditText dndEnd;
    private CheckBox compact;
    private TextView themeRow;
    private TextView accentRow;
    private LinearLayout previewBox;
    private TextView previewTitle;
    private TextView previewSub;
    private TextView previewOther;
    private TextView previewMine;
    private TextView previewChip;
    private TextView privacyFriends;
    private TextView privacyMessages;
    private TextView privacyOnline;
    private TextView showBioView;
    private TextView showPronounsView;
    private TextView showLocationView;
    private TextView showInterestsView;
    private TextView showWebsiteView;
    private TextView showDobView;
    private TextView showMutualView;
    private LinearLayout accountsHost;

    private String privacyFriendsValue = "everyone";
    private String privacyMessagesValue = "friends";
    private String privacyOnlineValue = "everyone";
    private String showBioValue = "friends";
    private String showPronounsValue = "friends";
    private String showLocationValue = "private";
    private String showInterestsValue = "private";
    private String showWebsiteValue = "private";
    private String showDobValue = "private";
    private String showMutualValue = "friends";
    private String selectedTheme = "dark";
    private String selectedAccent = "violet";
    private String appliedUsername = "";
    private Runnable pendingHandleCheck;
    private int handleCheckSeq = 0;
    private JSONObject profile;
    private boolean stopped = false;
    private boolean loading = false;
    private int requestSeq = 0;

    MeScreen(MainActivity activity) {
        this.a = activity;
    }

    View build() {
        a.setScreen(this);

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);

        LinearLayout header = Ui.row(a);
        Ui.pad(header, a, 20, 20, 20, 8);
        header.addView(Ui.bold(a, "You", 24f, Ui.TEXT),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView signOutTop = Ui.text(a, "Sign out", 13f, Ui.DANGER);
        signOutTop.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(signOutTop, a);
        signOutTop.setPadding(Ui.dp(a, 10), Ui.dp(a, 6), 0, Ui.dp(a, 6));
        signOutTop.setContentDescription("Sign out of this account");
        signOutTop.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                confirmSignOut();
            }
        });
        header.addView(signOutTop);
        root.addView(header);

        ScrollView scroll = new ScrollView(a);
        LinearLayout body = Ui.col(a);
        Ui.pad(body, a, 16, 6, 16, 32);
        scroll.addView(body, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        body.addView(hero());

        body.addView(Ui.section(a, "PROFILE"));
        LinearLayout profileCard = Ui.card(a);
        body.addView(profileCard);
        profileCard.addView(fieldLabel("Display name"));
        displayName = Ui.input(a, "How friends see you");
        displayName.setSingleLine(true);
        profileCard.addView(displayName, wide(0));
        profileCard.addView(fieldLabel("Username (global)"));
        username = Ui.input(a, "lowercase, 3-20, letters/numbers/_");
        username.setSingleLine(true);
        username.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(Editable s) { scheduleUsernameCheck(); }
        });
        profileCard.addView(username, wide(0));
        usernameNote = Ui.text(a, "", 12f, Ui.MUTED);
        usernameNote.setPadding(0, Ui.dp(a, 4), 0, 0);
        usernameNote.setVisibility(View.GONE);
        profileCard.addView(usernameNote);
        profileCard.addView(fieldLabel("Bio"));
        bio = Ui.input(a, "A line about you");
        bio.setMaxLines(3);
        profileCard.addView(bio, wide(0));
        profileCard.addView(fieldLabel("Pronouns"));
        pronouns = Ui.input(a, "e.g. they/them");
        pronouns.setSingleLine(true);
        profileCard.addView(pronouns, wide(0));
        profileCard.addView(fieldLabel("Location"));
        locationField = Ui.input(a, "City or timezone");
        locationField.setSingleLine(true);
        profileCard.addView(locationField, wide(0));
        profileCard.addView(fieldLabel("Interests"));
        interests = Ui.input(a, "Music, games, projects…");
        interests.setMaxLines(2);
        profileCard.addView(interests, wide(0));
        profileCard.addView(fieldLabel("Website"));
        website = Ui.input(a, "https://…");
        website.setSingleLine(true);
        profileCard.addView(website, wide(0));
        profileCard.addView(fieldLabel("Birthday (YYYY-MM-DD)"));
        dateOfBirth = Ui.input(a, "YYYY-MM-DD");
        dateOfBirth.setSingleLine(true);
        profileCard.addView(dateOfBirth, wide(0));
        dobExact = check(profileCard, "Show exact birthday date (otherwise month & year)");
        TextView saveProfile = Ui.button(a, "Save profile", Ui.ACCENT, Ui.ON_ACCENT);
        profileCard.addView(saveProfile, wide(12));
        saveProfile.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                saveProfile();
            }
        });

        body.addView(Ui.section(a, "ACCOUNT"));
        LinearLayout accountCard = Ui.card(a);
        body.addView(accountCard);
        emailLine = Ui.text(a, a.session.email, 13.5f, Ui.MUTED);
        accountCard.addView(emailLine);
        serverRow = choiceRow(accountCard, "Server URL", a.session.baseUrl);
        serverRow.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { editServerUrl(); }
        });
        accountCard.addView(fieldLabel("Change password"));
        passwordNew = Ui.input(a, "New password");
        passwordNew.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passwordNew.setSingleLine(true);
        accountCard.addView(passwordNew, wide(0));
        passwordAgain = Ui.input(a, "Confirm new password");
        passwordAgain.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passwordAgain.setSingleLine(true);
        accountCard.addView(passwordAgain, wide(8));
        TextView updatePassword = Ui.button(a, "Update password", Ui.FIELD, Ui.TEXT);
        accountCard.addView(updatePassword, wide(10));
        updatePassword.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                changePassword();
            }
        });

        body.addView(Ui.section(a, "PRIVACY & VISIBILITY"));
        LinearLayout privacyCard = Ui.card(a);
        body.addView(privacyCard);
        privacyFriends = choiceRow(privacyCard, "Friend requests", "");
        privacyMessages = choiceRow(privacyCard, "Who can message you", "");
        privacyOnline = choiceRow(privacyCard, "Online status", "");
        privacyFriends.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                choose("Who can send friend requests", privacyFriendsValue, true, new Pick() {
                    public void picked(String value) {
                        privacyFriendsValue = value;
                        paintPrivacy();
                    }
                });
            }
        });
        privacyMessages.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                choose("Who can message you", privacyMessagesValue, false, new Pick() {
                    public void picked(String value) {
                        privacyMessagesValue = value;
                        paintPrivacy();
                    }
                });
            }
        });
        privacyOnline.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                choose("Online status visibility", privacyOnlineValue, true, new Pick() {
                    public void picked(String value) {
                        privacyOnlineValue = value;
                        paintPrivacy();
                    }
                });
            }
        });
        showBioView = fieldVisRow(privacyCard, "Bio visibility", new GetStr() {
            public String get() { return showBioValue; }
        }, new Pick() {
            public void picked(String v) { showBioValue = v; paintPrivacy(); }
        });
        showPronounsView = fieldVisRow(privacyCard, "Pronouns visibility", new GetStr() {
            public String get() { return showPronounsValue; }
        }, new Pick() {
            public void picked(String v) { showPronounsValue = v; paintPrivacy(); }
        });
        showLocationView = fieldVisRow(privacyCard, "Location visibility", new GetStr() {
            public String get() { return showLocationValue; }
        }, new Pick() {
            public void picked(String v) { showLocationValue = v; paintPrivacy(); }
        });
        showInterestsView = fieldVisRow(privacyCard, "Interests visibility", new GetStr() {
            public String get() { return showInterestsValue; }
        }, new Pick() {
            public void picked(String v) { showInterestsValue = v; paintPrivacy(); }
        });
        showWebsiteView = fieldVisRow(privacyCard, "Website visibility", new GetStr() {
            public String get() { return showWebsiteValue; }
        }, new Pick() {
            public void picked(String v) { showWebsiteValue = v; paintPrivacy(); }
        });
        showDobView = fieldVisRow(privacyCard, "Birthday visibility", new GetStr() {
            public String get() { return showDobValue; }
        }, new Pick() {
            public void picked(String v) { showDobValue = v; paintPrivacy(); }
        });
        showMutualView = fieldVisRow(privacyCard, "Shared spaces visibility", new GetStr() {
            public String get() { return showMutualValue; }
        }, new Pick() {
            public void picked(String v) { showMutualValue = v; paintPrivacy(); }
        });

        body.addView(Ui.section(a, "NOTIFICATIONS"));
        LinearLayout notifCard = Ui.card(a);
        body.addView(notifCard);
        notifMessages = check(notifCard, "New direct messages");
        notifRequests = check(notifCard, "Friend requests");
        notifAccepts = check(notifCard, "Accepted requests");
        notifUnread = check(notifCard, "Unread space messages");
        sound = check(notifCard, "Notification sound");
        dndEnabled = check(notifCard, "Quiet Hours (Do Not Disturb)");
        dndEnabled.setChecked(a.session.dndEnabled);
        LinearLayout dndRow = Ui.row(a);
        Ui.pad(dndRow, a, 0, 4, 0, 4);
        dndRow.addView(Ui.text(a, "Quiet window:", 12.5f, Ui.MUTED));
        dndStart = Ui.input(a, "22:00");
        dndStart.setText(a.session.dndStart);
        LinearLayout.LayoutParams d1 = new LinearLayout.LayoutParams(
                Ui.dp(a, 78), ViewGroup.LayoutParams.WRAP_CONTENT);
        d1.leftMargin = Ui.dp(a, 8);
        dndRow.addView(dndStart, d1);
        TextView toLbl = Ui.text(a, "to", 12.5f, Ui.MUTED);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.leftMargin = Ui.dp(a, 6);
        tp.rightMargin = Ui.dp(a, 6);
        dndRow.addView(toLbl, tp);
        dndEnd = Ui.input(a, "07:00");
        dndEnd.setText(a.session.dndEnd);
        LinearLayout.LayoutParams d2 = new LinearLayout.LayoutParams(
                Ui.dp(a, 78), ViewGroup.LayoutParams.WRAP_CONTENT);
        dndRow.addView(dndEnd, d2);
        notifCard.addView(dndRow);

        TextView saveNotif = Ui.button(a, "Save notifications", Ui.ACCENT, Ui.ON_ACCENT);
        notifCard.addView(saveNotif, wide(12));
        saveNotif.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                saveNotifications();
            }
        });
        notifCard.addView(fieldLabel("Per-space notifications"));
        spaceNotifHost = Ui.col(a);
        notifCard.addView(spaceNotifHost);
        renderSpaceNotifPrefs();

        body.addView(Ui.section(a, "APPEARANCE"));
        LinearLayout appearanceCard = Ui.card(a);
        body.addView(appearanceCard);
        themeRow = choiceRow(appearanceCard, "Theme", themeLabel(a.session.theme));
        selectedTheme = a.session.theme == null ? "dark" : a.session.theme;
        themeRow.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                chooseTheme();
            }
        });
        accentRow = choiceRow(appearanceCard, "Accent colour", accentLabel(a.session.accent));
        selectedAccent = Ui.normalizeAccent(a.session.accent);
        accentRow.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                chooseAccent();
            }
        });
        compact = check(appearanceCard, "Compact message layout");
        compact.setChecked("compact".equals(a.session.layout));
        compact.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                updatePreviewCard();
            }
        });

        appearanceCard.addView(fieldLabel("Live theme preview"));
        previewBox = Ui.col(a);
        Ui.pad(previewBox, a, 12, 10, 12, 10);
        LinearLayout.LayoutParams pvLp = wide(6);
        previewTitle = Ui.bold(a, "Cove Preview", 13f, Ui.TEXT);
        previewSub = Ui.text(a, "Instant message styling before saving", 11.5f, Ui.MUTED);
        previewOther = Ui.text(a, "Alex: Looks super clean!", 12.5f, Ui.TEXT);
        Ui.pad(previewOther, a, 10, 6, 10, 6);
        previewMine = Ui.text(a, "You: Ready to apply", 12.5f, 0xFFFFFFFF);
        Ui.pad(previewMine, a, 10, 6, 10, 6);
        previewChip = Ui.bold(a, "Accent pill", 11f, Ui.ON_ACCENT);
        Ui.pad(previewChip, a, 10, 4, 10, 4);
        LinearLayout.LayoutParams pGap = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pGap.topMargin = Ui.dp(a, 6);
        previewBox.addView(previewTitle);
        previewBox.addView(previewSub);
        previewBox.addView(previewOther, pGap);
        LinearLayout.LayoutParams pMineLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pMineLp.topMargin = Ui.dp(a, 5);
        pMineLp.gravity = Gravity.END;
        previewBox.addView(previewMine, pMineLp);
        previewBox.addView(previewChip, pGap);
        appearanceCard.addView(previewBox, pvLp);
        updatePreviewCard();

        TextView saveAppearance = Ui.button(a, "Save appearance", Ui.ACCENT, Ui.ON_ACCENT);
        appearanceCard.addView(saveAppearance, wide(12));
        saveAppearance.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                saveAppearance();
            }
        });

        body.addView(Ui.section(a, "ACCOUNTS"));
        LinearLayout accountsCard = Ui.card(a);
        body.addView(accountsCard);
        accountsCard.addView(Ui.text(a,
                "Switch between accounts saved on this device. Each account loads its own friends, spaces and messages.",
                12.5f, Ui.MUTED));
        accountsHost = Ui.col(a);
        LinearLayout.LayoutParams accountsParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        accountsParams.topMargin = Ui.dp(a, 10);
        accountsCard.addView(accountsHost, accountsParams);
        TextView addAccount = Ui.button(a, "+ Add another account", Ui.FIELD, Ui.TEXT);
        accountsCard.addView(addAccount, wide(10));
        addAccount.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.addAccount();
            }
        });

        TextView signOut = Ui.button(a, "Sign out of this account", Ui.FIELD, Ui.DANGER);
        body.addView(signOut, wide(22));
        signOut.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                confirmSignOut();
            }
        });

        renderAccounts();
        JSONObject cached = DataCache.object(a.session, "me-profile");
        if (cached != null) apply(cached);
        load();
        return root;
    }

    /* ------------------------------------------------------------- pieces */

    private View hero() {
        LinearLayout card = Ui.card(a);
        bannerView = new ImageView(a);
        bannerView.setScaleType(ImageView.ScaleType.CENTER_CROP);
        bannerView.setBackgroundColor(Ui.FIELD);
        bannerView.setVisibility(View.GONE);
        LinearLayout.LayoutParams bannerParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 96));
        bannerParams.bottomMargin = Ui.dp(a, 12);
        card.addView(bannerView, bannerParams);

        LinearLayout top = Ui.row(a);
        card.addView(top);

        avatarHost = Ui.col(a);
        top.addView(avatarHost);
        paintAvatar();

        LinearLayout info = Ui.col(a);
        LinearLayout.LayoutParams infoParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        infoParams.leftMargin = Ui.dp(a, 14);
        top.addView(info, infoParams);

        heading = Ui.bold(a, a.session.displayName(), 19f, Ui.TEXT);
        info.addView(heading);
        handleLine = Ui.text(a, "", 12.5f, Ui.MUTED);
        handleLine.setPadding(0, Ui.dp(a, 2), 0, 0);
        info.addView(handleLine);

        LinearLayout actions = Ui.row(a);
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        actionParams.topMargin = Ui.dp(a, 12);
        card.addView(actions, actionParams);

        TextView change = Ui.button(a, "Avatar", Ui.FIELD, Ui.TEXT);
        actions.addView(change);
        change.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                uploadAvatar();
            }
        });

        TextView bannerBtn = Ui.button(a, "Banner", Ui.FIELD, Ui.TEXT);
        LinearLayout.LayoutParams bParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bParams.leftMargin = Ui.dp(a, 8);
        actions.addView(bannerBtn, bParams);
        bannerBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                uploadBanner();
            }
        });

        TextView previewBtn = Ui.button(a, "Preview", Ui.FIELD, Ui.ACCENT);
        LinearLayout.LayoutParams pParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pParams.leftMargin = Ui.dp(a, 8);
        actions.addView(previewBtn, pParams);
        previewBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                ProfileDialog.show(a, a.session.userId, heading.getText().toString());
            }
        });

        LinearLayout removeRow = Ui.row(a);
        LinearLayout.LayoutParams rrParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rrParams.topMargin = Ui.dp(a, 4);
        card.addView(removeRow, rrParams);

        TextView remove = Ui.text(a, "Remove avatar", 12.5f, Ui.DANGER);
        Ui.minTouchTarget(remove, a);
        remove.setGravity(Gravity.CENTER_VERTICAL);
        remove.setPadding(0, Ui.dp(a, 4), Ui.dp(a, 14), Ui.dp(a, 4));
        remove.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                removeAvatar();
            }
        });
        removeRow.addView(remove);

        removeBannerBtn = Ui.text(a, "Remove banner", 12.5f, Ui.DANGER);
        Ui.minTouchTarget(removeBannerBtn, a);
        removeBannerBtn.setGravity(Gravity.CENTER_VERTICAL);
        removeBannerBtn.setPadding(0, Ui.dp(a, 4), 0, Ui.dp(a, 4));
        removeBannerBtn.setVisibility(View.GONE);
        removeBannerBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                removeBanner();
            }
        });
        removeRow.addView(removeBannerBtn);

        return card;
    }

    private void paintAvatar() {
        if (avatarHost == null) return;
        avatarHost.removeAllViews();
        String url = profile == null ? a.session.accountAvatar : profile.optString("avatarUrl", "");
        String name = profile == null ? a.session.displayName()
                : Ui.cleanName(profile.optString("displayName", ""), a.session.displayName());
        avatarHost.addView(Ui.avatarView(a, a.session, name, url, 64));
    }

    private TextView fieldLabel(String text) {
        TextView view = Ui.bold(a, text, 11.5f, Ui.MUTED);
        view.setPadding(0, Ui.dp(a, 12), 0, Ui.dp(a, 6));
        return view;
    }

    private LinearLayout.LayoutParams wide(int topDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = Ui.dp(a, topDp);
        return params;
    }

    private CheckBox check(LinearLayout parent, String label) {
        CheckBox box = new CheckBox(a);
        box.setText(label);
        box.setTextColor(Ui.TEXT);
        box.setTextSize(13.5f);
        parent.addView(box);
        return box;
    }

    private TextView choiceRow(LinearLayout parent, String label, String value) {
        LinearLayout row = Ui.row(a);
        row.setMinimumHeight(Ui.dp(a, 48));
        Ui.pad(row, a, 0, 10, 0, 10);
        row.addView(Ui.text(a, label, 13.5f, Ui.TEXT),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView current = Ui.text(a, value, 13f, Ui.ACCENT);
        current.setMinHeight(Ui.dp(a, 48));
        current.setGravity(Gravity.CENTER_VERTICAL | Gravity.END);
        current.setClickable(true);
        current.setFocusable(true);
        current.setContentDescription(label + ": " + value + ". Double tap to change.");
        row.addView(current);
        parent.addView(row);
        return current;
    }

    private interface Pick {
        void picked(String value);
    }

    private interface GetStr {
        String get();
    }

    private TextView fieldVisRow(LinearLayout parent, final String label, final GetStr current, final Pick pick) {
        final TextView row = choiceRow(parent, label, "");
        row.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                final String[] values = {"everyone", "friends", "private"};
                final String[] labels = {"Everyone", "Friends only", "Private (only me)"};
                String cur = current.get();
                int checked = 0;
                for (int i = 0; i < values.length; i += 1) if (values[i].equals(cur)) checked = i;
                new AlertDialog.Builder(a)
                        .setTitle(label)
                        .setSingleChoiceItems(labels, checked, new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface dialog, int which) {
                                dialog.dismiss();
                                pick.picked(values[which]);
                                savePrivacy();
                            }
                        })
                        .setNegativeButton("Cancel", null)
                        .show();
            }
        });
        return row;
    }

    private void chooseTheme() {
        final String[] values = {"dark", "midnight", "amoled", "light", "system"};
        final String[] labels = {"Cove Dark", "Midnight", "AMOLED Black", "Light", "System Default"};
        int checked = 0;
        for (int i = 0; i < values.length; i += 1) if (values[i].equals(selectedTheme)) checked = i;
        new AlertDialog.Builder(a)
                .setTitle("Choose theme")
                .setSingleChoiceItems(labels, checked, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        dialog.dismiss();
                        selectedTheme = values[which];
                        if (themeRow != null) themeRow.setText(labels[which]);
                        updatePreviewCard();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void chooseAccent() {
        final String[] values = {"violet", "ocean", "lavender", "emerald", "amber", "rose"};
        final String[] labels = {"Electric Violet", "Ocean Cyan", "Soft Lavender", "Emerald Mint", "Warm Amber", "Rose Pink"};
        int checked = 0;
        for (int i = 0; i < values.length; i += 1) if (values[i].equals(selectedAccent)) checked = i;
        new AlertDialog.Builder(a)
                .setTitle("Choose accent style")
                .setSingleChoiceItems(labels, checked, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        dialog.dismiss();
                        selectedAccent = values[which];
                        if (accentRow != null) accentRow.setText(labels[which]);
                        updatePreviewCard();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private String themeLabel(String theme) {
        if ("midnight".equals(theme)) return "Midnight";
        if ("amoled".equals(theme)) return "AMOLED Black";
        if ("light".equals(theme)) return "Light";
        if ("system".equals(theme)) return "System Default";
        return "Cove Dark";
    }

    private String accentLabel(String accent) {
        String norm = Ui.normalizeAccent(accent);
        if ("ocean".equals(norm)) return "Ocean Cyan";
        if ("lavender".equals(norm)) return "Soft Lavender";
        if ("emerald".equals(norm)) return "Emerald Mint";
        if ("amber".equals(norm)) return "Warm Amber";
        if ("rose".equals(norm)) return "Rose Pink";
        return "Electric Violet";
    }

    private void updatePreviewCard() {
        if (previewBox == null) return;
        int prevBg = Ui.BG, prevPanel = Ui.PANEL, prevField = Ui.FIELD, prevText = Ui.TEXT,
                prevMuted = Ui.MUTED, prevAccent = Ui.ACCENT, prevOnAccent = Ui.ON_ACCENT,
                prevMine = Ui.MINE, prevBubble = Ui.BUBBLE, prevOk = Ui.OK, prevDanger = Ui.DANGER,
                prevDiv = Ui.DIVIDER, prevChip = Ui.CHIP_BG;
        boolean prevLight = Ui.LIGHT, prevCompact = Ui.COMPACT;

        Ui.applyAppearance(selectedTheme, selectedAccent,
                compact != null && compact.isChecked() ? "compact" : "comfortable", a);
        previewBox.setBackground(Ui.round(Ui.BG, Ui.dp(a, 12)));
        previewTitle.setTextColor(Ui.TEXT);
        previewSub.setTextColor(Ui.MUTED);
        previewSub.setText(themeLabel(selectedTheme) + " · " + accentLabel(selectedAccent)
                + (Ui.COMPACT ? " · Compact" : " · Comfortable"));
        int py = Ui.COMPACT ? 4 : 7;
        previewOther.setTextColor(Ui.TEXT);
        previewOther.setBackground(Ui.round(Ui.BUBBLE, Ui.dp(a, 10)));
        Ui.pad(previewOther, a, 10, py, 10, py);
        previewMine.setTextColor(0xFFFFFFFF);
        previewMine.setBackground(Ui.round(Ui.MINE, Ui.dp(a, 10)));
        Ui.pad(previewMine, a, 10, py, 10, py);
        previewChip.setTextColor(Ui.ON_ACCENT);
        previewChip.setBackground(Ui.round(Ui.ACCENT, Ui.dp(a, 999)));

        Ui.BG = prevBg; Ui.PANEL = prevPanel; Ui.FIELD = prevField; Ui.TEXT = prevText;
        Ui.MUTED = prevMuted; Ui.ACCENT = prevAccent; Ui.ON_ACCENT = prevOnAccent;
        Ui.MINE = prevMine; Ui.BUBBLE = prevBubble; Ui.OK = prevOk; Ui.DANGER = prevDanger;
        Ui.DIVIDER = prevDiv; Ui.CHIP_BG = prevChip; Ui.LIGHT = prevLight; Ui.COMPACT = prevCompact;
    }

    private void scheduleUsernameCheck() {
        if (pendingHandleCheck != null) a.handler().removeCallbacks(pendingHandleCheck);
        if (username == null || usernameNote == null) return;
        final String q = username.getText().toString().trim().toLowerCase();
        if (q.length() == 0 || q.equals(appliedUsername)) {
            usernameNote.setVisibility(View.GONE);
            return;
        }
        if (!q.matches("^[a-z0-9_]{3,20}$")) {
            usernameNote.setVisibility(View.VISIBLE);
            usernameNote.setTextColor(Ui.DANGER);
            usernameNote.setText("3-20 lowercase letters, numbers, or _.");
            return;
        }
        final int seq = ++handleCheckSeq;
        pendingHandleCheck = new Runnable() {
            public void run() {
                if (stopped || seq != handleCheckSeq) return;
                String enc = q;
                try { enc = java.net.URLEncoder.encode(q, "UTF-8"); } catch (Exception ignored) { }
                a.api.exec("GET", "/api/username/check?q=" + enc, null, null, new Api.Done() {
                    public void ok(JSONObject body) {
                        if (stopped || seq != handleCheckSeq) return;
                        boolean avail = body.optBoolean("available", false);
                        usernameNote.setVisibility(View.VISIBLE);
                        usernameNote.setTextColor(avail ? Ui.OK : Ui.DANGER);
                        usernameNote.setText(avail ? "@" + q + " is available" : "@" + q + " is taken");
                    }
                    public void fail(String m, int s) { }
                });
            }
        };
        a.handler().postDelayed(pendingHandleCheck, 350);
    }

    private void choose(String title, String current, boolean allowNobody, final Pick pick) {
        final String[] values = allowNobody
                ? new String[]{"everyone", "friends", "nobody"}
                : new String[]{"everyone", "friends", "requests"};
        final String[] labels = allowNobody
                ? new String[]{"Everyone", "Friends", "Nobody"}
                : new String[]{"Everyone", "Friends only", "Message requests only"};
        int checked = 0;
        for (int i = 0; i < values.length; i += 1) if (values[i].equals(current)) checked = i;
        new AlertDialog.Builder(a)
                .setTitle(title)
                .setSingleChoiceItems(labels, checked, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        dialog.dismiss();
                        pick.picked(values[which]);
                        savePrivacy();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void paintPrivacy() {
        if (privacyFriends != null) {
            String lbl = labelFor(privacyFriendsValue, true);
            privacyFriends.setText(lbl);
            privacyFriends.setContentDescription("Friend requests: " + lbl + ". Double tap to change.");
        }
        if (privacyMessages != null) {
            String lbl = labelFor(privacyMessagesValue, false);
            privacyMessages.setText(lbl);
            privacyMessages.setContentDescription("Who can message you: " + lbl + ". Double tap to change.");
        }
        if (privacyOnline != null) {
            String lbl = labelFor(privacyOnlineValue, true);
            privacyOnline.setText(lbl);
            privacyOnline.setContentDescription("Online status: " + lbl + ". Double tap to change.");
        }
        if (showBioView != null) showBioView.setText(visLabel(showBioValue));
        if (showPronounsView != null) showPronounsView.setText(visLabel(showPronounsValue));
        if (showLocationView != null) showLocationView.setText(visLabel(showLocationValue));
        if (showInterestsView != null) showInterestsView.setText(visLabel(showInterestsValue));
        if (showWebsiteView != null) showWebsiteView.setText(visLabel(showWebsiteValue));
        if (showDobView != null) showDobView.setText(visLabel(showDobValue));
        if (showMutualView != null) showMutualView.setText(visLabel(showMutualValue));
    }

    private String visLabel(String value) {
        if ("everyone".equals(value)) return "Everyone";
        if ("friends".equals(value)) return "Friends only";
        return "Private";
    }

    private String labelFor(String value, boolean allowNobody) {
        if ("nobody".equals(value)) return "Nobody";
        if ("requests".equals(value)) return "Message requests only";
        if ("friends".equals(value)) return allowNobody ? "Friends" : "Friends only";
        return "Everyone";
    }

    /* -------------------------------------------------------------- data */

    private void load() {
        if (loading || stopped) return;
        loading = true;
        final String account = a.session.userId;
        final int seq = ++requestSeq;
        a.api.exec("GET", "/api/me/profile", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                loading = false;
                if (stopped || seq != requestSeq || !account.equals(a.session.userId)) return;
                JSONObject value = body.optJSONObject("profile");
                if (value != null) {
                    DataCache.putObject(a.session, "me-profile", value);
                    apply(value);
                }
            }

            public void fail(String message, int status) {
                loading = false;
                if (!stopped && profile == null) a.toast(message);
            }
        });
    }

    private void apply(JSONObject value) {
        if (value == null || stopped) return;
        profile = value;
        String name = Ui.cleanName(value.optString("displayName", ""), a.session.displayName());
        String handle = value.optString("username", "");
        if (Ui.badName(handle)) handle = "";
        appliedUsername = handle;
        heading.setText(name);
        handleLine.setText(handle.length() > 0 ? "@" + handle : "No username yet");
        emailLine.setText(a.session.email);
        username.setText(handle);
        if (usernameNote != null) usernameNote.setVisibility(View.GONE);
        displayName.setText("You".equals(name) ? "" : name);
        bio.setText(value.optString("bio", ""));
        if (pronouns != null) pronouns.setText(value.optString("pronouns", ""));
        if (locationField != null) locationField.setText(value.optString("location", ""));
        if (interests != null) interests.setText(value.optString("interests", ""));
        if (website != null) website.setText(value.optString("website", ""));
        if (dateOfBirth != null) dateOfBirth.setText(value.optString("dateOfBirth", ""));
        if (dobExact != null) dobExact.setChecked(value.optBoolean("dobExact", false));

        privacyFriendsValue = value.optString("privacyFriendRequests", "everyone");
        privacyMessagesValue = value.optString("privacyMessages", "friends");
        privacyOnlineValue = value.optString("onlineVisibility", "everyone");
        showBioValue = value.optString("showBio", "friends");
        showPronounsValue = value.optString("showPronouns", "friends");
        showLocationValue = value.optString("showLocation", "private");
        showInterestsValue = value.optString("showInterests", "private");
        showWebsiteValue = value.optString("showWebsite", "private");
        showDobValue = value.optString("showDob", "private");
        showMutualValue = value.optString("showMutualSpaces", "friends");
        paintPrivacy();

        JSONObject notif = value.optJSONObject("notif");
        notifMessages.setChecked(notif == null || notif.optBoolean("messages", true));
        notifRequests.setChecked(notif == null || notif.optBoolean("requests", true));
        notifAccepts.setChecked(notif == null || notif.optBoolean("accepts", true));
        notifUnread.setChecked(notif == null || notif.optBoolean("unread", true));
        sound.setChecked(value.optBoolean("sound", true));
        if (dndEnabled != null) dndEnabled.setChecked(value.optBoolean("dndEnabled", false));
        if (dndStart != null) dndStart.setText(value.optString("dndStart", "22:00"));
        if (dndEnd != null) dndEnd.setText(value.optString("dndEnd", "07:00"));
        a.session.dndEnabled = value.optBoolean("dndEnabled", false);
        a.session.dndStart = value.optString("dndStart", "22:00");
        a.session.dndEnd = value.optString("dndEnd", "07:00");
        compact.setChecked("compact".equals(value.optString("layout", "comfortable")));
        selectedTheme = value.optString("theme", "dark");
        selectedAccent = Ui.normalizeAccent(value.optString("accent", "violet"));
        if (themeRow != null) themeRow.setText(themeLabel(selectedTheme));
        if (accentRow != null) accentRow.setText(accentLabel(selectedAccent));
        updatePreviewCard();

        String bannerUrl = value.optString("bannerUrl", "");
        if (bannerView != null) {
            if (bannerUrl.length() > 0) {
                bannerView.setVisibility(View.VISIBLE);
                Ui.loadImage(bannerView, Ui.absolute(a.session, bannerUrl), Ui.mediaHref(a.session, bannerUrl));
            } else {
                bannerView.setVisibility(View.GONE);
            }
        }
        if (removeBannerBtn != null) {
            removeBannerBtn.setVisibility(bannerUrl.length() > 0 ? View.VISIBLE : View.GONE);
        }

        a.session.updateProfile(a, name, value.optString("avatarUrl", ""));
        paintAvatar();
        renderAccounts();
    }

    private void saveProfile() {
        JSONObject payload = new JSONObject();
        try {
            String handle = username.getText().toString().trim().toLowerCase();
            if (handle.length() > 0) payload.put("username", handle);
            payload.put("displayName", displayName.getText().toString().trim());
            payload.put("bio", bio.getText().toString().trim());
            if (pronouns != null) payload.put("pronouns", pronouns.getText().toString().trim());
            if (locationField != null) payload.put("location", locationField.getText().toString().trim());
            if (interests != null) payload.put("interests", interests.getText().toString().trim());
            if (website != null) payload.put("website", website.getText().toString().trim());
            if (dateOfBirth != null) payload.put("dateOfBirth", dateOfBirth.getText().toString().trim());
            if (dobExact != null) payload.put("dobExact", dobExact.isChecked());
        } catch (Exception ignored) { }

        a.api.exec("PATCH", "/api/me/profile", payload, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Profile saved.");
                JSONObject value = body.optJSONObject("profile");
                if (value != null) apply(value);
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void savePrivacy() {
        JSONObject payload = new JSONObject();
        try {
            payload.put("privacyFriendRequests", privacyFriendsValue);
            payload.put("privacyMessages", privacyMessagesValue);
            payload.put("onlineVisibility", privacyOnlineValue);
            payload.put("showBio", showBioValue);
            payload.put("showPronouns", showPronounsValue);
            payload.put("showLocation", showLocationValue);
            payload.put("showInterests", showInterestsValue);
            payload.put("showWebsite", showWebsiteValue);
            payload.put("showDob", showDobValue);
            payload.put("showMutualSpaces", showMutualValue);
        } catch (Exception ignored) { }

        a.api.exec("PATCH", "/api/me/profile", payload, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Privacy saved.");
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void saveNotifications() {
        JSONObject notif = new JSONObject();
        JSONObject payload = new JSONObject();
        try {
            notif.put("messages", notifMessages.isChecked());
            notif.put("requests", notifRequests.isChecked());
            notif.put("accepts", notifAccepts.isChecked());
            notif.put("unread", notifUnread.isChecked());
            payload.put("notif", notif);
            payload.put("sound", sound.isChecked());
            boolean qhOn = dndEnabled != null && dndEnabled.isChecked();
            String qhStart = dndStart != null ? dndStart.getText().toString().trim() : "22:00";
            String qhEnd = dndEnd != null ? dndEnd.getText().toString().trim() : "07:00";
            if (qhStart.length() == 0) qhStart = "22:00";
            if (qhEnd.length() == 0) qhEnd = "07:00";
            payload.put("dndEnabled", qhOn);
            payload.put("dndStart", qhStart);
            payload.put("dndEnd", qhEnd);
            a.session.sound = sound.isChecked();
            a.session.dndEnabled = qhOn;
            a.session.dndStart = qhStart;
            a.session.dndEnd = qhEnd;
            a.session.save(a);
        } catch (Exception ignored) { }

        a.api.exec("PATCH", "/api/me/profile", payload, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Notifications saved.");
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void saveAppearance() {
        final String layout = compact.isChecked() ? "compact" : "comfortable";
        final String theme = selectedTheme == null ? "dark" : selectedTheme;
        final String accent = Ui.normalizeAccent(selectedAccent);
        JSONObject payload = new JSONObject();
        try {
            payload.put("layout", layout);
            payload.put("theme", theme);
            payload.put("accent", accent);
        } catch (Exception ignored) { }

        a.api.exec("PATCH", "/api/me/profile", payload, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Appearance saved.");
                a.applyAppearanceNow(theme, accent, layout);
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void changePassword() {
        String next = passwordNew.getText().toString();
        String again = passwordAgain.getText().toString();
        if (next.length() < 6) {
            a.toast("Your password needs at least 6 characters.");
            return;
        }
        if (!next.equals(again)) {
            a.toast("Those two passwords don't match.");
            return;
        }
        a.api.setPassword(next, new Api.Done() {
            public void ok(JSONObject body) {
                passwordNew.setText("");
                passwordAgain.setText("");
                a.toast("Password updated.");
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void uploadAvatar() {
        a.pickImage(new MainActivity.ImagePick() {
            public void picked(String type, byte[] bytes) {
                a.api.upload("/api/me/avatar", bytes, type, new Api.Done() {
                    public void ok(JSONObject body) {
                        a.toast("Profile picture updated.");
                        load();
                    }

                    public void fail(String message, int status) {
                        a.toast(message);
                    }
                });
            }
        });
    }

    private void removeAvatar() {
        a.api.exec("DELETE", "/api/me/avatar", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Profile picture removed.");
                load();
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void uploadBanner() {
        a.pickImage(new MainActivity.ImagePick() {
            public void picked(String type, byte[] bytes) {
                a.api.upload("/api/me/banner", bytes, type, new Api.Done() {
                    public void ok(JSONObject body) {
                        a.toast("Profile banner updated.");
                        load();
                    }

                    public void fail(String message, int status) {
                        a.toast(message);
                    }
                });
            }
        });
    }

    private void removeBanner() {
        a.api.exec("DELETE", "/api/me/banner", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Profile banner removed.");
                load();
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void renderAccounts() {
        if (accountsHost == null) return;
        accountsHost.removeAllViews();
        JSONArray list = a.session.accounts(a);

        if (list.length() == 0) {
            accountsHost.addView(Ui.text(a, "No saved accounts on this device.", 12.5f, Ui.MUTED));
            return;
        }

        for (int i = 0; i < list.length(); i += 1) {
            final JSONObject entry = list.optJSONObject(i);
            if (entry == null) continue;
            final String uid = entry.optString("uid", "");
            boolean active = uid.equals(a.session.userId);
            String name = entry.optString("display", "");
            name = Ui.cleanName(name, "Account");

            LinearLayout row = Ui.row(a);
            row.setBackground(Ui.round(active ? Ui.CHIP_BG : Ui.FIELD, Ui.dp(a, 12)));
            Ui.pad(row, a, 10, 9, 10, 9);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            params.topMargin = Ui.dp(a, 8);
            row.setLayoutParams(params);

            row.addView(Ui.avatarView(a, a.session, name, entry.optString("avatar", ""), 34));

            LinearLayout info = Ui.col(a);
            LinearLayout.LayoutParams infoParams = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            infoParams.leftMargin = Ui.dp(a, 10);
            row.addView(info, infoParams);
            info.addView(Ui.text(a, name, 14f, Ui.TEXT));
            info.addView(Ui.text(a, active ? "Current account" : "Saved account",
                    11.5f, active ? Ui.ACCENT : Ui.MUTED));

            if (active) {
                TextView badge = Ui.bold(a, "Current", 10.5f, Ui.ACCENT);
                row.addView(badge);
            } else {
                TextView swap = Ui.button(a, "Switch", Ui.FIELD, Ui.TEXT);
                row.addView(swap);
                swap.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (!a.switchAccount(uid)) a.toast("That saved session is no longer valid.");
                    }
                });
                TextView forget = Ui.text(a, "✕", 15f, Ui.DANGER);
                forget.setPadding(Ui.dp(a, 10), 0, Ui.dp(a, 4), 0);
                forget.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        confirmRemove(uid, name2(entry));
                    }
                });
                row.addView(forget);
            }

            accountsHost.addView(row);
        }
    }

    private String name2(JSONObject entry) {
        String name = entry.optString("display", "");
        return Ui.cleanName(name, "Account");
    }

    private void confirmRemove(final String uid, String name) {
        new AlertDialog.Builder(a)
                .setTitle("Remove saved account?")
                .setMessage("“" + name + "” will be forgotten on this device. You can sign in again later.")
                .setPositiveButton("Remove", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.session.removeAccount(a, uid);
                        renderAccounts();
                        a.toast("Saved account removed.");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void confirmSignOut() {
        new AlertDialog.Builder(a)
                .setTitle("Sign out?")
                .setMessage("This ends the session on this device and removes it from saved accounts. "
                        + "Your other saved accounts stay.")
                .setPositiveButton("Sign out", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.forceSignOut();
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void editServerUrl() {
        final EditText urlInput = Ui.input(a, "https://...");
        urlInput.setSingleLine(true);
        urlInput.setText(a.session.baseUrl);
        urlInput.setSelection(a.session.baseUrl.length());
        new AlertDialog.Builder(a)
                .setTitle("Cove server URL")
                .setMessage("Change only if you host your own Cove Worker. Preview is the default.")
                .setView(urlInput)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        String next = urlInput.getText().toString().trim();
                        if (next.length() > 0 && !next.startsWith("https://") && !next.startsWith("http://")) {
                            a.toast("Server URL must start with https:// or http://");
                            return;
                        }
                        a.session.setBaseUrl(a, next);
                        if (serverRow != null) serverRow.setText(a.session.baseUrl);
                        a.toast("Server updated.");
                    }
                })
                .setNeutralButton("Use Preview default", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        a.session.setBaseUrl(a, "");
                        if (serverRow != null) serverRow.setText(a.session.baseUrl);
                        a.toast("Reset to Preview server.");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void renderSpaceNotifPrefs() {
        if (spaceNotifHost == null) return;
        JSONArray spaces = DataCache.array(a.session, "spaces");
        paintSpaceNotifList(spaces);
        a.api.exec("GET", "/api/prefs/spaces", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped) return;
                Session.syncSpacePrefs(a, body.optJSONObject("spaces"));
                a.api.exec("GET", "/api/spaces/mine", null, null, new Api.Done() {
                    public void ok(JSONObject spBody) {
                        if (stopped) return;
                        JSONArray list = spBody.optJSONArray("spaces");
                        DataCache.putArray(a.session, "spaces", list);
                        paintSpaceNotifList(list);
                    }
                    public void fail(String m, int s) { }
                });
            }
            public void fail(String m, int s) { }
        });
    }

    private void paintSpaceNotifList(JSONArray spaces) {
        if (stopped || spaceNotifHost == null) return;
        spaceNotifHost.removeAllViews();
        if (spaces == null || spaces.length() == 0) {
            spaceNotifHost.addView(Ui.text(a, "Join a space to customize per-space alerts.", 12f, Ui.MUTED));
            return;
        }
        for (int i = 0; i < spaces.length(); i += 1) {
            final JSONObject s = spaces.optJSONObject(i);
            if (s == null) continue;
            final String sSlug = s.optString("id", "");
            final String sName = s.optString("name", "Space");
            String lvl = Session.spaceLevel(a, sSlug);
            String lvlText = "mentions".equals(lvl) ? "Mentions only"
                    : ("muted".equals(lvl) ? "Muted" : "All messages");
            String summary = lvlText + " · " + (Session.spaceBadgeEnabled(a, sSlug) ? "Badge" : "No badge")
                    + " · " + (Session.spaceSoundEnabled(a, sSlug) ? "Sound" : "Silent");
            TextView row = choiceRow(spaceNotifHost, sName, summary);
            row.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    final String[] levelValues = {"all", "mentions", "muted"};
                    final String[] levelLabels = {"All messages", "Mentions only", "Muted"};
                    final int[] pickIdx = {0};
                    String cur = Session.spaceLevel(a, sSlug);
                    for (int idx = 0; idx < levelValues.length; idx += 1) {
                        if (levelValues[idx].equals(cur)) pickIdx[0] = idx;
                    }
                    new AlertDialog.Builder(a)
                            .setTitle("Notifications · " + sName)
                            .setSingleChoiceItems(levelLabels, pickIdx[0], new DialogInterface.OnClickListener() {
                                public void onClick(DialogInterface d, int which) {
                                    pickIdx[0] = which;
                                }
                            })
                            .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                                public void onClick(DialogInterface d, int w) {
                                    String nextLevel = levelValues[pickIdx[0]];
                                    boolean badgeOn = !"muted".equals(nextLevel);
                                    boolean soundOn = "all".equals(nextLevel);
                                    Session.setSpaceLevel(a, sSlug, nextLevel);
                                    Session.setSpaceBadge(a, sSlug, badgeOn);
                                    Session.setSpaceSound(a, sSlug, soundOn);
                                    Session.setSpaceNotification(a, sSlug, badgeOn);
                                    JSONObject p = new JSONObject();
                                    try {
                                        p.put("level", nextLevel);
                                        p.put("badge", badgeOn);
                                        p.put("sound", soundOn);
                                    } catch (Exception ignored) { }
                                    a.api.exec("PATCH", "/api/prefs/spaces/" + sSlug, p, null, null);
                                    paintSpaceNotifList(DataCache.array(a.session, "spaces"));
                                }
                            })
                            .setNegativeButton("Cancel", null)
                            .show();
                }
            });
        }
    }

    public void stop() {
        stopped = true;
        requestSeq += 1;
        handleCheckSeq += 1;
        if (pendingHandleCheck != null) a.handler().removeCallbacks(pendingHandleCheck);
    }
}
