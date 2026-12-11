package app.cove.chat;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.text.method.LinkMovementMethod;
import android.text.util.Linkify;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;

/** A single direct-message conversation with live polling. */
final class DmScreen implements MainActivity.Pausable {

    private final MainActivity a;
    private final int conversationId;
    private final String title;

    private ThreadPager pager;
    private EditText composer;
    private TextView send;
    private TextView subtitle;
    private long lastId = 0;
    private Runnable poll;
    private Api.Stream live;
    private TextView replyPreview;
    private long replyToId = 0;
    private String replyToName = "";
    private String replyToBody = "";
    private boolean stopped = false;
    private boolean loading = false;
    private boolean reloadingHistory = false;
    private int loadSeq = 0;
    private final ArrayDeque<JSONObject> sendQueue = new ArrayDeque<JSONObject>();
    private boolean sending = false;
    private String otherAccountId = "";
    private String otherAvatar = "";
    private LinearLayout attachStrip;
    private final java.util.List<JSONObject> pendingMedia = new java.util.ArrayList<JSONObject>();
    private int uploadingMedia = 0;
    private long initialJumpMsgId;
    private TypingHelper typingHelper;
    private LinearLayout jumpLatestBar;
    private boolean anchored = false;
    private TextView netBanner;
    private TextView clearDraftBtn;
    private final java.util.List<JSONObject> failedSends = new java.util.ArrayList<JSONObject>();
    private final java.util.List<FailedUpload> failedUploads = new java.util.ArrayList<FailedUpload>();

    private static final class FailedUpload {
        final String name;
        final String type;
        final byte[] bytes;
        FailedUpload(String name, String type, byte[] bytes) {
            this.name = name;
            this.type = type;
            this.bytes = bytes;
        }
    }

    DmScreen(MainActivity activity, int id, String name) {
        this(activity, id, name, 0L);
    }

    DmScreen(MainActivity activity, int id, String name, long initialJumpMsgId) {
        this.a = activity;
        this.conversationId = id;
        this.title = Ui.cleanName(name, "Chat");
        this.initialJumpMsgId = initialJumpMsgId;
    }

    View build() {
        a.setScreen(this);

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);

        LinearLayout header = Ui.row(a);
        header.setBackgroundColor(Ui.PANEL);
        Ui.pad(header, a, 8, 12, 12, 12);
        TextView back = Ui.text(a, "‹", 30f, Ui.ACCENT);
        back.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(back, a);
        back.setPadding(Ui.dp(a, 10), 0, Ui.dp(a, 10), Ui.dp(a, 4));
        back.setContentDescription("Back to chats");
        back.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.showShell(a.tab);
            }
        });
        header.addView(back);

        JSONArray cached = DataCache.array(a.session, "dms");
        String cachedStatus = "offline";
        long cachedSeen = 0L;
        for (int i = 0; cached != null && i < cached.length(); i += 1) {
            JSONObject conversation = cached.optJSONObject(i);
            if (conversation != null && conversation.optInt("id", 0) == conversationId) {
                JSONObject other = conversation.optJSONObject("other");
                if (other != null) {
                    otherAccountId = other.optString("id", "");
                    otherAvatar = other.optString("avatarUrl", "");
                    cachedStatus = other.optString("status", "offline");
                    cachedSeen = other.optLong("lastSeenAt", 0L);
                }
            }
        }
        View face = Ui.avatarView(a, a.session, title, otherAvatar, 34);
        face.setClickable(true);
        face.setFocusable(true);
        face.setContentDescription("View profile for " + title);
        face.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                ProfileDialog.show(a, otherAccountId, title);
            }
        });
        header.addView(face);

        LinearLayout titles = Ui.col(a);
        titles.setClickable(true);
        titles.setFocusable(true);
        titles.setContentDescription("View profile for " + title);
        titles.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                ProfileDialog.show(a, otherAccountId, title);
            }
        });
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        titleParams.leftMargin = Ui.dp(a, 10);
        header.addView(titles, titleParams);
        titles.addView(Ui.bold(a, title, 16f, Ui.TEXT));
        subtitle = Ui.text(a, Ui.presenceLine(cachedStatus, cachedSeen), 11.5f,
                "online".equals(cachedStatus) ? Ui.OK : Ui.MUTED);
        titles.addView(subtitle);

        TextView searchBtn = Ui.text(a, "🔍", 18f, Ui.ACCENT);
        searchBtn.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(searchBtn, a);
        searchBtn.setContentDescription("Search messages");
        searchBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                SearchDialog.show(a, "dm", null, String.valueOf(conversationId), title,
                        new SearchDialog.OnJump() {
                            public void jump(long messageId) { jumpToMessage(messageId); }
                        });
            }
        });
        header.addView(searchBtn);

        TextView notifBtn = Ui.text(a, "🔔", 18f, Ui.MUTED);
        notifBtn.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(notifBtn, a);
        notifBtn.setContentDescription("Notifications for " + title);
        notifBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openFriendNotifications();
            }
        });
        header.addView(notifBtn);

        root.addView(header);

        netBanner = Ui.text(a, "", 12f, Ui.TEXT);
        netBanner.setBackgroundColor(0x33FF7C92);
        netBanner.setGravity(Gravity.CENTER_VERTICAL);
        Ui.pad(netBanner, a, 12, 8, 12, 8);
        netBanner.setVisibility(View.GONE);
        netBanner.setClickable(true);
        netBanner.setFocusable(true);
        netBanner.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                retryFailedSends();
                load();
            }
        });
        root.addView(netBanner);

        pager = new ThreadPager(a);
        pager.emptyText("No messages yet. Say hello.");
        pager.renderer(new ThreadPager.Renderer() {
            public View view(JSONObject message) {
                return bubble(message);
            }
        });
        pager.olderLoader(new ThreadPager.OlderLoader() {
            public void load(long beforeId, ThreadPager.Reply reply) {
                loadOlderPage(beforeId, reply);
            }
        });
        root.addView(pager.scroll(), new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        jumpLatestBar = Ui.row(a);
        jumpLatestBar.setBackgroundColor(0x268B7CFF);
        Ui.pad(jumpLatestBar, a, 12, 6, 12, 6);
        jumpLatestBar.addView(Ui.text(a, "Viewing jumped messages", 12f, Ui.TEXT),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView jumpLatestBtn = Ui.button(a, "Jump to latest", Ui.ACCENT, Ui.ON_ACCENT);
        jumpLatestBtn.setTextSize(11.5f);
        Ui.pad(jumpLatestBtn, a, 10, 4, 10, 4);
        jumpLatestBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                anchored = false;
                jumpLatestBar.setVisibility(View.GONE);
                lastId = 0;
                pager.reset();
                load();
            }
        });
        jumpLatestBar.addView(jumpLatestBtn);
        jumpLatestBar.setVisibility(View.GONE);
        root.addView(jumpLatestBar);

        typingHelper = new TypingHelper(a);
        typingHelper.setTarget("dm", String.valueOf(conversationId), null);
        root.addView(typingHelper.view());

        LinearLayout tools = Ui.row(a);
        tools.setBackgroundColor(Ui.PANEL);
        Ui.pad(tools, a, 10, 6, 10, 0);

        TextView attachBtn = Ui.button(a, "+", Ui.FIELD, Ui.ACCENT);
        attachBtn.setTextSize(15f);
        attachBtn.setContentDescription("Attach file or image");
        Ui.pad(attachBtn, a, 12, 6, 12, 6);
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ap.rightMargin = Ui.dp(a, 6);
        attachBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { pickAndUpload(); }
        });
        tools.addView(attachBtn, ap);

        TextView emojiBtn = Ui.button(a, "☺", Ui.FIELD, Ui.TEXT);
        emojiBtn.setTextSize(15f);
        emojiBtn.setContentDescription("Insert emoji");
        Ui.pad(emojiBtn, a, 12, 6, 12, 6);
        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ep.rightMargin = Ui.dp(a, 6);
        emojiBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                EmojiPicker.show(a, new Menus.ReactionPick() {
                    public void onPick(String emoji) { insertEmoji(emoji); }
                });
            }
        });
        tools.addView(emojiBtn, ep);

        TextView gifBtn = Ui.button(a, "GIF", Ui.FIELD, Ui.ACCENT);
        gifBtn.setTextSize(12f);
        gifBtn.setContentDescription("Search GIFs");
        Ui.pad(gifBtn, a, 12, 6, 12, 6);
        gifBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                GifPicker.show(a, null, new GifPicker.Pick() {
                    public void onPick(JSONObject gifMedia) {
                        addPendingMedia(gifMedia);
                    }
                });
            }
        });
        tools.addView(gifBtn);

        TextView voiceBtn = Ui.button(a, "🎤", Ui.FIELD, Ui.ACCENT);
        voiceBtn.setTextSize(13f);
        voiceBtn.setContentDescription("Record voice message");
        Ui.pad(voiceBtn, a, 10, 6, 10, 6);
        voiceBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                VoiceHelper.openRecorder(a, new VoiceHelper.OnRecorded() {
                    public void onSend(byte[] bytes, String fileName, String mime, long durationMs) {
                        uploadAndSendVoice(bytes, fileName, mime, durationMs);
                    }
                });
            }
        });
        tools.addView(voiceBtn);

        TextView schedBtn = Ui.button(a, "⏰", Ui.FIELD, Ui.ACCENT);
        schedBtn.setTextSize(13f);
        schedBtn.setContentDescription("Schedule message");
        Ui.pad(schedBtn, a, 10, 6, 10, 6);
        schedBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                String txt = composer != null ? composer.getText().toString().trim() : "";
                ScheduledMessagesDialog.openSchedulePrompt(a, "dm", null, conversationId, txt, new Runnable() {
                    public void run() {
                        if (composer != null) composer.setText("");
                    }
                });
            }
        });
        tools.addView(schedBtn);

        LinearLayout bar = Ui.row(a);
        bar.setBackgroundColor(Ui.PANEL);
        Ui.pad(bar, a, 10, 6, 10, 10);

        composer = Ui.input(a, "Message " + title);
        composer.setMaxLines(4);
        if (typingHelper != null) typingHelper.attachComposer(composer);
        clearDraftBtn = Ui.button(a, "Clear", Ui.FIELD, Ui.MUTED);
        clearDraftBtn.setTextSize(11f);
        Ui.pad(clearDraftBtn, a, 8, 6, 8, 6);
        clearDraftBtn.setContentDescription("Clear saved draft");
        clearDraftBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                composer.setText("");
                a.setDmDraft(conversationId, "");
                Session.clearDraft(a, "dm:" + conversationId);
                clearDraftBtn.setVisibility(View.GONE);
                a.toast("Draft cleared.");
            }
        });
        String savedDraft = Session.loadDraft(a, "dm:" + conversationId);
        if (savedDraft.length() == 0) savedDraft = a.dmDraft(conversationId);
        if (savedDraft.length() > 0) {
            composer.setText(savedDraft);
            composer.setSelection(savedDraft.length());
            clearDraftBtn.setVisibility(View.VISIBLE);
        } else {
            clearDraftBtn.setVisibility(View.GONE);
        }
        composer.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(android.text.Editable s) {
                String text = s == null ? "" : s.toString();
                if (clearDraftBtn != null) {
                    clearDraftBtn.setVisibility(text.trim().length() > 0 ? View.VISIBLE : View.GONE);
                }
                Session.saveDraft(a, "dm:" + conversationId, text);
            }
        });
        bar.addView(composer, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        LinearLayout.LayoutParams clrParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        clrParams.leftMargin = Ui.dp(a, 6);
        bar.addView(clearDraftBtn, clrParams);

        send = Ui.button(a, "Send", Ui.ACCENT, Ui.ON_ACCENT);
        send.setContentDescription("Send message");
        LinearLayout.LayoutParams sendParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sendParams.leftMargin = Ui.dp(a, 8);
        bar.addView(send, sendParams);
        send.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                sendMessage();
            }
        });

        replyPreview = Ui.text(a, "", 11.5f, Ui.MUTED);
        replyPreview.setBackgroundColor(Ui.FIELD);
        replyPreview.setMinimumHeight(Ui.dp(a, 44));
        replyPreview.setGravity(Gravity.CENTER_VERTICAL);
        replyPreview.setPadding(Ui.dp(a, 12), Ui.dp(a, 8), Ui.dp(a, 12), Ui.dp(a, 8));
        replyPreview.setVisibility(View.GONE);
        replyPreview.setClickable(true);
        replyPreview.setFocusable(true);
        replyPreview.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { clearReply(); }
        });
        root.addView(replyPreview);

        attachStrip = Ui.row(a);
        attachStrip.setBackgroundColor(Ui.PANEL);
        Ui.pad(attachStrip, a, 10, 6, 10, 2);
        attachStrip.setVisibility(View.GONE);
        android.widget.HorizontalScrollView attachScroll = new android.widget.HorizontalScrollView(a);
        attachScroll.setHorizontalScrollBarEnabled(false);
        attachScroll.addView(attachStrip);
        root.addView(attachScroll);

        root.addView(tools);
        root.addView(bar);

        load();
        refreshPresence();
        startStreamAndPoll();

        return root;
    }

    private long eventAfter = 0;

    private void startStreamAndPoll() {
        if (stopped) return;
        if (live != null) live.stop();
        live = a.api.stream(new Api.PathSource() {
            public String path() {
                return "/api/dms/events?conversation=" + conversationId
                        + (lastId > 0 ? "&after=" + lastId : "")
                        + (eventAfter > 0 ? "&eventAfter=" + eventAfter : "");
            }
        }, null, new Api.StreamLine() {
            public void line(JSONObject event) {
                String type = event.optString("type", "");
                if ("typing".equals(type) && event.optInt("targetId", conversationId) == conversationId) {
                    typingHelper.applySnapshot(event.optJSONArray("typists"));
                    return;
                }
                if ("dm_event".equals(type)) {
                    JSONObject inner = event.optJSONObject("event");
                    if (inner != null) {
                        eventAfter = Math.max(eventAfter, inner.optLong("id", 0));
                        applyDmEvent(inner);
                    } else if (event.optInt("conversationId", conversationId) == conversationId) {
                        reloadAll();
                    }
                    return;
                }
                if (!"dm".equals(event.optString("type", ""))) return;
                if (event.optInt("conversationId", conversationId) != conversationId) return;
                append(event.optJSONArray("messages"), false);
            }
        });
        if (poll != null) a.handler().removeCallbacks(poll);
        poll = new Runnable() {
            public void run() {
                if (stopped) return;
                load();
                a.handler().postDelayed(poll, 12000);
            }
        };
        a.handler().postDelayed(poll, 12000);
    }

    private void applyDmEvent(JSONObject inner) {
        if (stopped || pager == null || inner == null) return;
        String kind = inner.optString("kind", "");
        long targetId = inner.optLong("messageId", 0);
        JSONObject payload = inner.optJSONObject("payload");
        if (targetId <= 0) {
            reloadAll();
            return;
        }
        java.util.List<JSONObject> list = pager.messages();
        if ("dm_delete".equals(kind)) {
            for (int i = list.size() - 1; i >= 0; i -= 1) {
                if (list.get(i).optLong("id", 0) == targetId) {
                    list.remove(i);
                    pager.repaint(false);
                    return;
                }
            }
            return;
        }
        if ("dm_edit".equals(kind) && payload != null) {
            for (JSONObject m : list) {
                if (m.optLong("id", 0) == targetId) {
                    try {
                        m.put("body", payload.optString("body", ""));
                        m.put("editedAt", payload.opt("editedAt"));
                    } catch (Exception ignored) { }
                    pager.repaint(false);
                    return;
                }
            }
            return;
        }
        if ("dm_reaction".equals(kind) && payload != null) {
            JSONArray r = payload.optJSONArray("reactions");
            for (JSONObject m : list) {
                if (m.optLong("id", 0) == targetId) {
                    try {
                        if (r != null) m.put("reactions", r);
                    } catch (Exception ignored) { }
                    pager.repaint(false);
                    return;
                }
            }
            return;
        }
        reloadAll();
    }

    public void pause() {
        if (typingHelper != null) typingHelper.clearOutgoing();
        if (composer != null) a.setDmDraft(conversationId, composer.getText().toString());
        if (live != null) {
            live.stop();
            live = null;
        }
        if (poll != null) a.handler().removeCallbacks(poll);
    }

    public void resume() {
        if (stopped) return;
        load();
        startStreamAndPoll();
    }

    private void load() {
        if (loading || anchored) return;
        if (initialJumpMsgId > 0) {
            long target = initialJumpMsgId;
            initialJumpMsgId = 0L;
            jumpToMessage(target);
            return;
        }
        loading = true;
        final int seq = loadSeq;
        String path = "/api/dms/" + conversationId + "/messages"
                + (lastId > 0 ? "?after=" + lastId : "");
        a.api.exec("GET", path, null, null, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped || seq != loadSeq) return;
                loading = false;
                hideNetBannerIfClear();
                append(body.optJSONArray("messages"), body.optBoolean("hasMore", false));
            }

            public void fail(String message, int status) {
                if (seq != loadSeq) return;
                loading = false;
                showNetError(status == 0 ? "Offline — reconnecting when back online" : message);
                if (pager.isEmpty()) pager.showNotice(message);
            }
        });
    }

    private void append(JSONArray messages, boolean hasMore) {
        if (stopped || messages == null) return;
        boolean merging = reloadingHistory;
        reloadingHistory = false;
        boolean first = lastId == 0 && !merging;
        if (messages.length() == 0) {
            if (merging) pager.mergeLatest(messages, false);
            else if (first) pager.setMessages(messages, false);
            return;
        }
        long newest = merging ? 0 : pager.newestId();
        boolean added = false;
        boolean incomingChime = false;
        for (int i = 0; i < messages.length(); i += 1) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            long id = message.optLong("id", 0);
            if (id <= newest) continue;
            newest = id;
            lastId = Math.max(lastId, id);
            String cid = message.optString("clientId", "");
            if (cid.length() > 0) pager.removePending(cid);
            long sentAt = message.optLong("createdAt", 0);
            if (!merging && !message.optBoolean("mine", false) && sentAt > 0) {
                if (!first) incomingChime = true;
                android.util.Log.d("CovePerf", "dm message " + id + " server->render "
                        + (System.currentTimeMillis() - sentAt) + "ms");
            }
            added = true;
        }
        if (merging) {
            pager.mergeLatest(messages, hasMore);
            return;
        }
        if (!added) return;
        if (first) pager.setMessages(messages, hasMore);
        else pager.append(messages);
        if (incomingChime) {
            boolean allowSound = otherAccountId.length() == 0
                    ? !Session.isQuietHoursNow(a)
                    : Session.shouldAlertDmMessage(a, otherAccountId);
            TonePlayer.play(a, a.session, allowSound);
        }
        a.api.exec("POST", "/api/dms/" + conversationId + "/read", new JSONObject(), null, null);
    }

    /** One server page above the oldest message held; the pager owns the merge. */
    private void loadOlderPage(final long beforeId, final ThreadPager.Reply reply) {
        a.api.exec("GET", "/api/dms/" + conversationId + "/messages?before=" + beforeId,
                null, null, new Api.Done() {
                    public void ok(JSONObject body) {
                        if (stopped) return;
                        reply.done(body.optJSONArray("messages"), body.optBoolean("hasMore", false));
                    }

                    public void fail(String message, int status) {
                        if (!stopped) reply.failed();
                    }
                });
    }

    private View bubble(JSONObject message) {
        boolean mine = message.optBoolean("mine", false);
        String text = message.optString("body", "");
        JSONArray media = message.optJSONArray("media");
        boolean hasMedia = media != null && media.length() > 0;
        long at = message.optLong("createdAt", 0);

        LinearLayout row = Ui.row(a);
        row.setGravity(mine ? Gravity.END : Gravity.START);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowParams.bottomMargin = Ui.dp(a, Ui.COMPACT ? 3 : 6);
        row.setLayoutParams(rowParams);

        LinearLayout bubble = Ui.col(a);
        bubble.setBackground(Ui.round(mine ? Ui.MINE : Ui.BUBBLE, Ui.dp(a, 14)));
        Ui.pad(bubble, a, 12, Ui.COMPACT ? 6 : 9, 12, Ui.COMPACT ? 5 : 7);

        final long parent = message.optLong("replyTo", 0);
        if (parent > 0) {
            String quoteStr = resolveReplyQuote(parent);
            TextView quote = Ui.text(a, quoteStr, 10.5f, mine ? 0xFFE6E0FF : Ui.ACCENT);
            quote.setPadding(0, Ui.dp(a, 3), 0, Ui.dp(a, 5));
            quote.setClickable(true);
            quote.setFocusable(true);
            quote.setContentDescription("Jump to replied message");
            quote.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    if (pager == null || !pager.scrollToMessage(parent)) {
                        a.toast("Original message isn't loaded yet — scroll up to load older history.");
                    }
                }
            });
            bubble.addView(quote);
        }

        if (text.length() > 0 || !hasMedia) {
            int fg = mine ? 0xFFFFFFFF : Ui.TEXT;
            TextView body = Ui.text(a, text.length() == 0 ? "…" : text, 14.5f, fg);
            body.setAutoLinkMask(Linkify.WEB_URLS);
            body.setLinkTextColor(mine ? 0xFFE3DCFF : Ui.ACCENT);
            body.setText(text.length() == 0 ? "…" : text);
            body.setMovementMethod(LinkMovementMethod.getInstance());
            body.setMaxWidth(Ui.dp(a, 250));
            bubble.addView(body);
        }

        if (hasMedia) {
            View mediaView = MediaHelper.renderMediaBlock(a, media, mine);
            LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            if (text.length() > 0) mp.topMargin = Ui.dp(a, 6);
            bubble.addView(mediaView, mp);
        }

        final long messageId = message.optLong("id", 0);
        JSONArray reactions = message.optJSONArray("reactions");
        if (reactions != null && reactions.length() > 0) {
            LinearLayout chips = Ui.row(a);
            chips.setPadding(0, Ui.dp(a, 3), 0, 0);
            for (int i = 0; i < reactions.length(); i += 1) {
                JSONObject reaction = reactions.optJSONObject(i);
                if (reaction == null) continue;
                final String emoji = reaction.optString("emoji", "");
                int count = reaction.optInt("count", 1);
                TextView chip = Ui.text(a, emoji + (count > 1 ? " " + count : ""), 12f, Ui.ACCENT);
                chip.setPadding(Ui.dp(a, 9), Ui.dp(a, 5), Ui.dp(a, 9), Ui.dp(a, 5));
                chip.setMinimumHeight(Ui.dp(a, 32));
                chip.setBackground(Ui.round(0x338B7CFF, Ui.dp(a, 8)));
                chip.setClickable(true);
                chip.setContentDescription(emoji + " reaction, " + count + (count == 1 ? " person" : " people"));
                LinearLayout.LayoutParams chipParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                chipParams.rightMargin = Ui.dp(a, 5);
                chip.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (messageId > 0) showReactors(messageId, emoji);
                    }
                });
                chips.addView(chip, chipParams);
            }
            bubble.addView(chips);
        }

        long editedAt = message.optLong("editedAt", 0);
        TextView time = Ui.text(a, Ui.clock(at) + (editedAt > 0 ? " · edited" : ""),
                10f, mine ? 0xFFD8D2FF : Ui.MUTED);
        time.setGravity(Gravity.END);
        time.setPadding(0, Ui.dp(a, 2), 0, 0);
        bubble.addView(time);

        if (!mine) {
            final String senderName = Ui.cleanName(message.optString("senderName", ""), title);
            View face = Ui.avatarView(a, a.session,
                    message.optString("senderName", ""),
                    message.optString("senderAvatar", ""), 30);
            LinearLayout.LayoutParams faceParams = new LinearLayout.LayoutParams(
                    Ui.dp(a, 30), Ui.dp(a, 30));
            faceParams.rightMargin = Ui.dp(a, 8);
            face.setClickable(true);
            face.setFocusable(true);
            face.setContentDescription("View profile for " + senderName);
            face.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    ProfileDialog.show(a, message.optString("senderAccountId", ""),
                            message.optString("senderName", ""));
                }
            });
            row.addView(face, faceParams);
        }

        if (message.optLong("id", 0) > 0) {
            bubble.setFocusable(true);
            bubble.setContentDescription((mine ? "You" : title) + ": "
                    + (text.length() == 0 ? "Attachment" : text)
                    + (editedAt > 0 ? ", edited" : "") + ", " + Ui.clock(at));
            bubble.setOnLongClickListener(new View.OnLongClickListener() {
                public boolean onLongClick(View view) {
                    messageActions(message);
                    return true;
                }
            });
        }

        row.addView(bubble);
        return row;
    }

    private void messageActions(final JSONObject message) {
        final long id = message.optLong("id", 0);
        final String text = message.optString("body", "");
        final boolean mine = message.optBoolean("mine", false);
        java.util.ArrayList<Menus.Item> items = new java.util.ArrayList<Menus.Item>();

        items.add(Menus.item("↩", "Reply", new Runnable() {
            public void run() {
                replyToId = id;
                replyToName = mine ? "You" : Ui.cleanName(message.optString("senderName", ""), "Cove user");
                replyToBody = text;
                replyPreview.setText("↩ " + replyToName + ": " + text);
                replyPreview.setContentDescription("Replying to " + replyToName + ". Double tap to cancel.");
                replyPreview.setVisibility(View.VISIBLE);
                composer.requestFocus();
            }
        }));
        items.add(Menus.item("🔖", "Save message", new Runnable() {
            public void run() {
                SavedDialog.saveMessage(a, "dm", null, conversationId, 0L, id);
            }
        }));
        items.add(Menus.item("⏰", "Remind me", new Runnable() {
            public void run() {
                RemindersDialog.create(a, "dm", null, conversationId, 0L, id, text);
            }
        }));
        if (text.length() > 0) {
            items.add(Menus.item("⧉", "Copy text", new Runnable() {
                public void run() {
                    ClipboardManager clipboard = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                    clipboard.setPrimaryClip(ClipData.newPlainText("Cove message", text));
                    a.toast("Message copied.");
                }
            }));
        }
        if (!mine) {
            items.add(Menus.item("👤", "View profile", new Runnable() {
                public void run() {
                    ProfileDialog.show(a, message.optString("senderAccountId", ""),
                            message.optString("senderName", ""));
                }
            }));
        }
        if (mine) {
            items.add(Menus.item("✎", "Edit message", new Runnable() {
                public void run() { editMessage(id, text, message); }
            }));
        }
        items.add(Menus.item("🙈", "Delete for me", new Runnable() {
            public void run() { deleteMessage(id, "me"); }
        }));
        if (mine) {
            items.add(Menus.danger("🗑", "Delete for everyone", new Runnable() {
                public void run() { deleteMessage(id, "all"); }
            }));
        }

        java.util.List<String> quick = java.util.Arrays.asList(
                "👍", "❤️", "😂", "🔥", "😮", "😢", "🎉");
        Menus.show(a, "Message", mine ? "You" : message.optString("senderName", ""),
                quick, mineReactions(message),
                new Menus.ReactionPick() {
                    public void onPick(String emoji) { toggleReaction(id, message, emoji); }
                },
                new Runnable() {
                    public void run() {
                        EmojiPicker.show(a, new Menus.ReactionPick() {
                            public void onPick(String emoji) { toggleReaction(id, message, emoji); }
                        });
                    }
                },
                items.toArray(new Menus.Item[0]));
    }

    private void editMessage(final long id, String currentBody, final JSONObject localMsg) {
        final EditText input = Ui.input(a, "Message");
        input.setText(currentBody);
        input.setSelection(currentBody.length());
        new AlertDialog.Builder(a)
                .setTitle("Edit message")
                .setView(input)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        String next = input.getText().toString().trim();
                        JSONArray media = localMsg.optJSONArray("media");
                        if (next.length() == 0 && (media == null || media.length() == 0)) {
                            a.toast("Message can't be empty.");
                            return;
                        }
                        JSONObject payload = new JSONObject();
                        try { payload.put("body", next); } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/dms/" + conversationId + "/messages/" + id,
                                payload, null, new Api.Done() {
                                    public void ok(JSONObject body) {
                                        JSONObject updated = body.optJSONObject("message");
                                        if (updated != null) {
                                            try {
                                                localMsg.put("body", updated.optString("body", ""));
                                                localMsg.put("editedAt", updated.opt("editedAt"));
                                            } catch (Exception ignored) { }
                                            pager.repaint(false);
                                        } else {
                                            reloadAll();
                                        }
                                    }

                                    public void fail(String message, int status) {
                                        a.toast(message);
                                    }
                                });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void showReactors(long id, String emoji) {
        a.api.exec("GET", "/api/dms/" + conversationId + "/messages/" + id
                        + "/reactions?emoji=" + Reactors.query(emoji),
                null, null, new Api.Done() {
                    public void ok(JSONObject body) { Reactors.show(a, body.optString("emoji", ""), body); }
                    public void fail(String message, int status) { a.toast(message); }
                });
    }

    private java.util.Set<String> mineReactions(JSONObject message) {
        java.util.Set<String> mine = new java.util.HashSet<String>();
        JSONArray list = message.optJSONArray("reactions");
        for (int i = 0; list != null && i < list.length(); i += 1) {
            JSONObject reaction = list.optJSONObject(i);
            if (reaction != null && reaction.optBoolean("mine", false)) {
                mine.add(reaction.optString("emoji", ""));
            }
        }
        return mine;
    }

    private void toggleReaction(long id, JSONObject message, String emoji) {
        if (mineReactions(message).contains(emoji)) unreact(id, emoji);
        else react(id, emoji);
    }

    private void react(final long id, String emoji) {
        JSONObject payload = new JSONObject();
        try { payload.put("emoji", emoji); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/dms/" + conversationId + "/messages/" + id + "/reactions", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                JSONArray updated = response.optJSONArray("reactions");
                if (updated != null && pager != null) {
                    for (JSONObject m : pager.messages()) {
                        if (m.optLong("id", 0) == id) {
                            try { m.put("reactions", updated); } catch (Exception ignored) { }
                            pager.repaint(false);
                            return;
                        }
                    }
                }
                reloadAll();
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void unreact(final long id, String emoji) {
        JSONObject payload = new JSONObject();
        try { payload.put("emoji", emoji); } catch (Exception ignored) { }
        a.api.exec("DELETE", "/api/dms/" + conversationId + "/messages/" + id + "/reactions", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                JSONArray updated = response.optJSONArray("reactions");
                if (updated != null && pager != null) {
                    for (JSONObject m : pager.messages()) {
                        if (m.optLong("id", 0) == id) {
                            try { m.put("reactions", updated); } catch (Exception ignored) { }
                            pager.repaint(false);
                            return;
                        }
                    }
                }
                reloadAll();
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void deleteMessage(long id, final String scope) {
        JSONObject payload = new JSONObject();
        try { payload.put("scope", scope); } catch (Exception ignored) { }
        a.api.exec("DELETE", "/api/dms/" + conversationId + "/messages/" + id, payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                a.toast("me".equals(scope) ? "Message hidden." : "Message deleted.");
                reloadAll();
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void clearReply() {
        replyToId = 0;
        replyToName = "";
        replyToBody = "";
        if (replyPreview != null) replyPreview.setVisibility(View.GONE);
    }

    private void reloadAll() {
        if (stopped) return;
        loadSeq += 1;
        loading = false;
        reloadingHistory = !pager.messages().isEmpty();
        lastId = 0;
        load();
    }

    private String resolveReplyQuote(long parentId) {
        if (pager != null) {
            for (JSONObject m : pager.messages()) {
                if (m.optLong("id", 0) == parentId) {
                    String who = m.optBoolean("mine", false)
                            ? "You" : Ui.cleanName(m.optString("senderName", ""), title);
                    String snippet = m.optString("body", "").trim();
                    if (snippet.length() == 0) snippet = "Attachment";
                    if (snippet.length() > 48) snippet = snippet.substring(0, 48) + "…";
                    return "↩ " + who + ": " + snippet;
                }
            }
        }
        return "↩ Original message unavailable";
    }

    private void refreshPresence() {
        if (otherAccountId.length() == 0 || subtitle == null) return;
        a.api.exec("GET", "/api/users/" + otherAccountId + "/profile", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped || subtitle == null) return;
                JSONObject profile = body.optJSONObject("profile");
                if (profile == null) return;
                String status = profile.optString("status", "offline");
                long seen = profile.optLong("lastSeenAt", 0L);
                subtitle.setText(Ui.presenceLine(status, seen));
                subtitle.setTextColor("online".equals(status) ? Ui.OK : Ui.MUTED);
            }
            public void fail(String message, int status) { }
        });
    }

    private void openFriendNotifications() {
        if (otherAccountId.length() == 0) return;
        final String[] levelValues = {"all", "muted"};
        final String[] levelLabels = {"All direct messages", "Muted"};
        final int[] picked = {"muted".equals(Session.friendLevel(a, otherAccountId)) ? 1 : 0};
        new AlertDialog.Builder(a)
                .setTitle("Notifications · " + title)
                .setSingleChoiceItems(levelLabels, picked[0], new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int which) {
                        picked[0] = which;
                    }
                })
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int which) {
                        String lvl = levelValues[picked[0]];
                        boolean on = "all".equals(lvl);
                        Session.setFriendLevel(a, otherAccountId, lvl);
                        Session.setFriendBadge(a, otherAccountId, on);
                        Session.setFriendSound(a, otherAccountId, on);
                        JSONObject p = new JSONObject();
                        try {
                            p.put("level", lvl);
                            p.put("badge", on);
                            p.put("sound", on);
                        } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/prefs/friends/" + otherAccountId, p, null, new Api.Done() {
                            public void ok(JSONObject body) { a.toast("Notification settings saved."); }
                            public void fail(String message, int status) { a.toast(message); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void insertEmoji(String emoji) {
        if (composer == null || emoji == null) return;
        int start = Math.max(0, composer.getSelectionStart());
        int end = Math.max(0, composer.getSelectionEnd());
        composer.getText().replace(Math.min(start, end), Math.max(start, end), emoji);
    }

    private void pickAndUpload() {
        if (pendingMedia.size() >= 10) {
            a.toast("Maximum 10 attachments per message.");
            return;
        }
        a.pickAttachment(new MainActivity.FilePick() {
            public void picked(final String name, final String type, final byte[] bytes) {
                if (stopped) return;
                if (pendingMedia.size() + uploadingMedia >= 10) {
                    a.toast("Maximum 10 attachments per message.");
                    return;
                }
                uploadAttachment(name, type, bytes);
            }
        });
    }

    private void uploadAttachment(final String name, final String type, final byte[] bytes) {
        uploadingMedia += 1;
        a.toast("Uploading " + name + "…");
        a.api.upload("/api/me/dm-files", bytes, type, name, new Api.Done() {
            public void ok(JSONObject body) {
                uploadingMedia = Math.max(0, uploadingMedia - 1);
                hideNetBannerIfClear();
                JSONObject file = body.optJSONObject("file");
                if (file != null) addPendingMedia(file);
            }
            public void fail(String message, int status) {
                uploadingMedia = Math.max(0, uploadingMedia - 1);
                failedUploads.add(new FailedUpload(name, type, bytes));
                renderAttachStrip();
                a.toast("Upload failed — tap chip to retry or remove.");
            }
        });
    }

    private void addPendingMedia(JSONObject item) {
        if (item == null || pendingMedia.size() >= 10) return;
        pendingMedia.add(item);
        renderAttachStrip();
    }

    private void renderAttachStrip() {
        if (attachStrip == null) return;
        attachStrip.removeAllViews();
        if (pendingMedia.isEmpty() && failedUploads.isEmpty()) {
            attachStrip.setVisibility(View.GONE);
            return;
        }
        attachStrip.setVisibility(View.VISIBLE);
        for (int i = 0; i < pendingMedia.size(); i += 1) {
            final int idx = i;
            JSONObject item = pendingMedia.get(i);
            String label = item.optString("name", "Attachment") + " ×";
            TextView chip = Ui.button(a, label, Ui.FIELD, Ui.TEXT);
            chip.setTextSize(11.5f);
            Ui.pad(chip, a, 10, 6, 10, 6);
            chip.setContentDescription("Remove attachment " + item.optString("name", "file"));
            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    if (idx >= 0 && idx < pendingMedia.size()) {
                        pendingMedia.remove(idx);
                        renderAttachStrip();
                    }
                }
            });
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(a, 6);
            attachStrip.addView(chip, cp);
        }
        for (int i = 0; i < failedUploads.size(); i += 1) {
            final FailedUpload fu = failedUploads.get(i);
            TextView retryChip = Ui.button(a, "↻ " + fu.name + " (Retry)", 0x33FF7C92, Ui.DANGER);
            retryChip.setTextSize(11.5f);
            Ui.pad(retryChip, a, 10, 6, 10, 6);
            retryChip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    failedUploads.remove(fu);
                    renderAttachStrip();
                    uploadAttachment(fu.name, fu.type, fu.bytes);
                }
            });
            TextView rmChip = Ui.button(a, "×", Ui.FIELD, Ui.MUTED);
            rmChip.setTextSize(11.5f);
            Ui.pad(rmChip, a, 8, 6, 8, 6);
            rmChip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    failedUploads.remove(fu);
                    renderAttachStrip();
                }
            });
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(a, 4);
            attachStrip.addView(retryChip, cp);
            attachStrip.addView(rmChip, cp);
        }
    }

    private void sendMessage() {
        if (typingHelper != null) typingHelper.clearOutgoing();
        final String text = composer.getText().toString().trim();
        if (text.length() == 0 && pendingMedia.isEmpty()) return;
        if (uploadingMedia > 0) {
            a.toast("Wait for uploads to finish.");
            return;
        }
        composer.setText("");
        a.setDmDraft(conversationId, "");
        Session.clearDraft(a, "dm:" + conversationId);
        if (clearDraftBtn != null) clearDraftBtn.setVisibility(View.GONE);
        final JSONArray mediaArr = new JSONArray();
        for (JSONObject m : pendingMedia) mediaArr.put(m);
        pendingMedia.clear();
        renderAttachStrip();

        final String clientId = java.util.UUID.randomUUID().toString();
        JSONObject optimistic = new JSONObject();
        try {
            optimistic.put("body", text);
            optimistic.put("mine", true);
            optimistic.put("clientId", clientId);
            optimistic.put("createdAt", System.currentTimeMillis());
            if (mediaArr.length() > 0) optimistic.put("media", mediaArr);
        } catch (Exception ignored) { }
        pager.addPending(clientId, bubble(optimistic));

        JSONObject body = new JSONObject();
        try {
            body.put("body", text);
            body.put("clientId", clientId);
            if (mediaArr.length() > 0) body.put("media", mediaArr);
            if (replyToId > 0) body.put("replyTo", replyToId);
        } catch (Exception ignored) { }
        sendQueue.add(body);
        clearReply();
        pumpSendQueue();
    }

    /** Serialized POSTs keep server ids in send order, so nobody sees a jump. */
    private void pumpSendQueue() {
        if (sending || stopped) return;
        final JSONObject body = sendQueue.poll();
        if (body == null) {
            send.setEnabled(true);
            return;
        }
        sending = true;
        send.setEnabled(false);
        final String clientId = body.optString("clientId", "");
        a.api.exec("POST", "/api/dms/" + conversationId + "/messages", body, null, new Api.Done() {
            public void ok(JSONObject response) {
                removePending(clientId);
                sending = false;
                hideNetBannerIfClear();
                load();
                pumpSendQueue();
            }

            public void fail(String message, int status) {
                sending = false;
                if (status == 0 || status >= 500 || status == 408 || status == 429) {
                    failedSends.add(body);
                    showNetError("⚠ Couldn't send (" + failedSends.size() + " pending) — Tap to retry");
                    a.handler().postDelayed(new Runnable() {
                        public void run() {
                            if (!stopped && !failedSends.isEmpty()) retryFailedSends();
                        }
                    }, 3500);
                } else {
                    removePending(clientId);
                    if (composer.getText().toString().trim().length() == 0) {
                        composer.setText(body.optString("body", ""));
                    }
                    a.toast(message);
                }
                pumpSendQueue();
            }
        });
    }

    private void removePending(String clientId) {
        if (pager != null) pager.removePending(clientId);
    }

    private void jumpToMessage(final long targetId) {
        if (stopped || targetId <= 0) return;
        a.api.exec("GET", "/api/dms/" + conversationId + "/messages?around=" + targetId,
                null, null, new Api.Done() {
                    public void ok(JSONObject body) {
                        if (stopped) return;
                        JSONArray msgs = body.optJSONArray("messages");
                        if (msgs != null) {
                            anchored = body.optBoolean("hasNewer", false);
                            if (jumpLatestBar != null) {
                                jumpLatestBar.setVisibility(anchored ? View.VISIBLE : View.GONE);
                            }
                            pager.setMessages(msgs, body.optBoolean("hasMore", false));
                            pager.scrollToMessageId(targetId);
                            a.api.exec("POST", "/api/dms/" + conversationId + "/read",
                                    new JSONObject(), null, null);
                        }
                    }
                    public void fail(String message, int status) { a.toast(message); }
                });
    }

    private void showNetError(String msg) {
        if (netBanner == null || stopped) return;
        netBanner.setText(msg == null || msg.length() == 0 ? "Reconnecting…" : msg);
        netBanner.setVisibility(View.VISIBLE);
    }

    private void hideNetBannerIfClear() {
        if (netBanner == null || !failedSends.isEmpty()) return;
        netBanner.setVisibility(View.GONE);
    }

    private void retryFailedSends() {
        if (failedSends.isEmpty() || stopped) return;
        java.util.List<JSONObject> copy = new java.util.ArrayList<JSONObject>(failedSends);
        failedSends.clear();
        for (JSONObject p : copy) sendQueue.add(p);
        hideNetBannerIfClear();
        pumpSendQueue();
    }

    public void stop() {
        stopped = true;
        if (typingHelper != null) typingHelper.stop();
        if (composer != null) {
            String t = composer.getText().toString();
            a.setDmDraft(conversationId, t);
            Session.saveDraft(a, "dm:" + conversationId, t);
        }
        if (live != null) live.stop();
        live = null;
        if (poll != null) a.handler().removeCallbacks(poll);
        if (pager != null) pager.stop();
    }

    private void uploadAndSendVoice(final byte[] bytes, final String fileName, final String mime, final long durationMs) {
        a.toast("Uploading voice message…");
        a.api.upload("/api/me/dm-files", bytes, mime, fileName, new Api.Done() {
            public void ok(JSONObject res) {
                try {
                    JSONObject item = res.optJSONObject("file");
                    if (item == null) {
                        item = new JSONObject()
                                .put("type", "audio")
                                .put("url", res.optString("url", ""))
                                .put("name", fileName)
                                .put("size", bytes.length)
                                .put("mime", mime);
                    }
                    item.put("type", "audio").put("durationMs", durationMs);
                    org.json.JSONArray media = new org.json.JSONArray().put(item);
                    JSONObject msgBody = new JSONObject().put("body", "").put("media", media);
                    a.api.exec("POST", "/api/dms/" + conversationId + "/messages", msgBody, null, new Api.Done() {
                        public void ok(JSONObject r) { a.toast("Voice message sent."); }
                        public void fail(String m, int s) { a.toast(m); }
                    });
                } catch (Exception e) {
                    a.toast("Could not send voice message.");
                }
            }
            public void fail(String m, int s) { a.toast(m); }
        });
    }
}
