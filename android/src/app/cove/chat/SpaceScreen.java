package app.cove.chat;

import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.text.method.LinkMovementMethod;
import android.text.util.Linkify;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;

/** A space room: the shared feed, polls, temporary conversations, members and moderation. */
final class SpaceScreen implements MainActivity.Pausable {

    private final MainActivity a;
    private final String slug;
    private String spaceName;

    private ThreadPager pager;
    private EditText composer;
    private TextView send;
    private TextView pollBtn;
    private TextView attachBtn;
    private TextView gifBtn;
    private TextView emojiBtn;
    private LinearLayout attachStrip;
    private final java.util.List<JSONObject> pendingMedia = new java.util.ArrayList<JSONObject>();
    private int uploadingMedia = 0;
    private TextView tempBtn;
    private android.widget.HorizontalScrollView tempBarScroll;
    private LinearLayout tempBar;
    private LinearLayout tempBanner;
    private TextView tempBannerTitle;
    private TextView tempBannerMeta;
    private TextView tempBannerClose;
    private TextView netBanner;
    private TextView clearDraftBtn;
    private String lastDraftKey = "";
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
    private LinearLayout pinnedBar;
    private TextView pinnedSummary;
    private JSONArray pinnedMessages = new JSONArray();
    private TextView titleView;
    private TextView subtitle;
    private long lastId = 0;
    private long since = 0;
    private int myUserId = 0;
    private JSONArray members;
    private FrameLayout iconHost;
    private String iconUrl = "";
    private String myRole = "member";
    private Runnable poll;
    private Runnable tempTick;
    private Api.Stream live;
    private final ArrayDeque<JSONObject> sendQueue = new ArrayDeque<JSONObject>();
    private boolean sending = false;
    private TextView replyPreview;
    private long replyToId = 0;
    private String replyToName = "";
    private String replyToBody = "";
    private boolean stopped = false;
    private boolean loading = false;
    private boolean reloadingHistory = false;
    private long recentReactionFloorId = 0;
    private int loadSeq = 0;

    private final Map<Long, JSONArray> reactionsMap = new HashMap<Long, JSONArray>();
    private final Map<Long, JSONObject> pollsMap = new HashMap<Long, JSONObject>();
    private String lastReactSig = "";
    private String lastPollSig = "";

    private JSONArray tempConvs = new JSONArray();
    private JSONObject tempCooldown = null;
    private JSONObject activeTempConv = null;

    private final long initialTempConvId;
    private long initialJumpMsgId;
    private TypingHelper typingHelper;
    private android.widget.HorizontalScrollView pulseBarScroll;
    private LinearLayout pulseBar;
    private TextView pulseBtn;
    private JSONArray pulses = new JSONArray();
    private LinearLayout jumpLatestBar;
    private boolean anchored = false;

    SpaceScreen(MainActivity activity, String slug, String name) {
        this(activity, slug, name, 0L, 0L);
    }

    SpaceScreen(MainActivity activity, String slug, String name, long initialTempConvId, long initialJumpMsgId) {
        this.a = activity;
        this.slug = slug;
        this.spaceName = name == null || name.length() == 0 ? "Space" : name;
        this.initialTempConvId = initialTempConvId;
        this.initialJumpMsgId = initialJumpMsgId;
    }

    View build() {
        a.setScreen(this);

        // Account-scoped cached membership lets the room paint instantly.
        JSONArray cachedMembers = DataCache.array(a.session, "members:" + slug);
        if (cachedMembers != null) members = cachedMembers;
        JSONArray cachedSpaces = DataCache.array(a.session, "spaces");
        for (int i = 0; cachedSpaces != null && i < cachedSpaces.length(); i += 1) {
            JSONObject cachedSpace = cachedSpaces.optJSONObject(i);
            if (cachedSpace != null && slug.equals(cachedSpace.optString("id", ""))) {
                iconUrl = cachedSpace.optString("iconUrl", "");
                myRole = cachedSpace.optString("role", myRole);
            }
        }

        LinearLayout root = Ui.col(a);
        root.setBackgroundColor(Ui.BG);

        LinearLayout header = Ui.row(a);
        header.setBackgroundColor(Ui.PANEL);
        Ui.pad(header, a, 8, 12, 10, 12);

        TextView back = Ui.text(a, "‹", 30f, Ui.ACCENT);
        back.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(back, a);
        back.setPadding(Ui.dp(a, 10), 0, Ui.dp(a, 8), Ui.dp(a, 4));
        back.setContentDescription("Back to spaces");
        back.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                a.showShell(a.tab);
            }
        });
        header.addView(back);

        iconHost = new FrameLayout(a);
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(
                Ui.dp(a, 54), Ui.dp(a, 54));
        header.addView(iconHost, iconParams);

        LinearLayout titles = Ui.col(a);
        header.addView(titles, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        titleView = Ui.bold(a, spaceName, 16f, Ui.TEXT);
        titles.addView(titleView);
        subtitle = Ui.text(a, slug, 11.5f, Ui.MUTED);
        titles.addView(subtitle);
        if (members != null) {
            subtitle.setText(slug + " · " + members.length()
                    + (members.length() == 1 ? " member" : " members"));
        }

        TextView menu = Ui.text(a, "⋮", 22f, Ui.MUTED);
        menu.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(menu, a);
        menu.setPadding(Ui.dp(a, 12), 0, Ui.dp(a, 12), Ui.dp(a, 4));
        menu.setContentDescription("Space options");
        menu.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openMenu();
            }
        });

        TextView searchBtn = Ui.text(a, "🔍", 18f, Ui.ACCENT);
        searchBtn.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(searchBtn, a);
        searchBtn.setContentDescription("Search messages");
        searchBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { openSearch(); }
        });
        header.addView(searchBtn);

        pulseBtn = Ui.button(a, "⚡", 0x268B7CFF, Ui.ACCENT);
        pulseBtn.setTextSize(13f);
        pulseBtn.setContentDescription("Space Pulse");
        Ui.pad(pulseBtn, a, 9, 6, 9, 6);
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        plp.rightMargin = Ui.dp(a, 6);
        pulseBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { openPulseDialog(); }
        });
        header.addView(pulseBtn, plp);

        tempBtn = Ui.button(a, "Temp", 0x268B7CFF, Ui.ACCENT);
        tempBtn.setTextSize(12f);
        tempBtn.setContentDescription("Temporary conversations");
        Ui.pad(tempBtn, a, 10, 6, 10, 6);
        tempBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openTempConvDialog();
            }
        });
        header.addView(tempBtn);
        header.addView(menu);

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

        tempBarScroll = new android.widget.HorizontalScrollView(a);
        tempBarScroll.setHorizontalScrollBarEnabled(false);
        tempBarScroll.setBackgroundColor(Ui.PANEL);
        tempBar = Ui.row(a);
        Ui.pad(tempBar, a, 10, 6, 10, 6);
        tempBarScroll.addView(tempBar);
        tempBarScroll.setVisibility(View.GONE);
        root.addView(tempBarScroll);

        tempBanner = Ui.row(a);
        tempBanner.setBackgroundColor(Ui.FIELD);
        Ui.pad(tempBanner, a, 12, 8, 12, 8);
        LinearLayout bannerInfo = Ui.col(a);
        tempBannerTitle = Ui.bold(a, "", 13.5f, Ui.OK);
        tempBannerMeta = Ui.text(a, "", 11.5f, Ui.MUTED);
        bannerInfo.addView(tempBannerTitle);
        bannerInfo.addView(tempBannerMeta);
        tempBanner.addView(bannerInfo, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        tempBannerClose = Ui.button(a, "Close", 0x33FF7C92, Ui.DANGER);
        tempBannerClose.setTextSize(11.5f);
        tempBannerClose.setContentDescription("Close temporary conversation");
        Ui.pad(tempBannerClose, a, 9, 5, 9, 5);
        tempBannerClose.setVisibility(View.GONE);
        tempBannerClose.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                deleteActiveTempConv();
            }
        });
        tempBanner.addView(tempBannerClose);
        TextView backToSpace = Ui.button(a, "Back", Ui.FIELD, Ui.TEXT);
        backToSpace.setTextSize(11.5f);
        backToSpace.setContentDescription("Return to main space");
        Ui.pad(backToSpace, a, 9, 5, 9, 5);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.leftMargin = Ui.dp(a, 6);
        backToSpace.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                exitTempConv();
            }
        });
        tempBanner.addView(backToSpace, bp);
        tempBanner.setVisibility(View.GONE);
        root.addView(tempBanner);

        pulseBarScroll = new android.widget.HorizontalScrollView(a);
        pulseBarScroll.setHorizontalScrollBarEnabled(false);
        pulseBarScroll.setBackgroundColor(0x188B7CFF);
        pulseBar = Ui.row(a);
        Ui.pad(pulseBar, a, 10, 6, 10, 6);
        pulseBarScroll.addView(pulseBar);
        pulseBarScroll.setVisibility(View.GONE);
        root.addView(pulseBarScroll);

        pinnedBar = Ui.row(a);
        pinnedBar.setBackgroundColor(Ui.PANEL);
        Ui.pad(pinnedBar, a, 12, 8, 12, 8);
        pinnedBar.setMinimumHeight(Ui.dp(a, 44));
        pinnedBar.setClickable(true);
        pinnedBar.setFocusable(true);
        pinnedSummary = Ui.text(a, "", 12f, Ui.ACCENT);
        pinnedSummary.setMaxLines(1);
        pinnedSummary.setEllipsize(android.text.TextUtils.TruncateAt.END);
        pinnedBar.addView(pinnedSummary, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView pinnedOpen = Ui.bold(a, "View", 11.5f, Ui.MUTED);
        pinnedBar.addView(pinnedOpen);
        pinnedBar.setVisibility(View.GONE);
        pinnedBar.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { openPinnedDialog(); }
        });
        root.addView(pinnedBar);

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
            public void onClick(View view) { reloadLatestFromJump(); }
        });
        jumpLatestBar.addView(jumpLatestBtn);
        jumpLatestBar.setVisibility(View.GONE);
        root.addView(jumpLatestBar);

        typingHelper = new TypingHelper(a);
        typingHelper.setTarget("space", slug, slug);
        root.addView(typingHelper.view());

        LinearLayout tools = Ui.row(a);
        tools.setBackgroundColor(Ui.PANEL);
        Ui.pad(tools, a, 10, 6, 10, 0);

        attachBtn = Ui.button(a, "+", Ui.FIELD, Ui.ACCENT);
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

        emojiBtn = Ui.button(a, "☺", Ui.FIELD, Ui.TEXT);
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

        gifBtn = Ui.button(a, "GIF", Ui.FIELD, Ui.ACCENT);
        gifBtn.setTextSize(12f);
        gifBtn.setContentDescription("Search GIFs");
        Ui.pad(gifBtn, a, 12, 6, 12, 6);
        LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gp.rightMargin = Ui.dp(a, 6);
        gifBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                GifPicker.show(a, slug, new GifPicker.Pick() {
                    public void onPick(JSONObject gifMedia) { addPendingMedia(gifMedia); }
                });
            }
        });
        tools.addView(gifBtn, gp);

        pollBtn = Ui.button(a, "Poll", Ui.FIELD, Ui.ACCENT);
        pollBtn.setTextSize(12.5f);
        pollBtn.setContentDescription("Create poll");
        Ui.pad(pollBtn, a, 12, 6, 12, 6);
        pollBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openPollDialog();
            }
        });
        tools.addView(pollBtn);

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
                ScheduledMessagesDialog.openSchedulePrompt(a, "space", slug, 0L, txt, new Runnable() {
                    public void run() {
                        if (composer != null) composer.setText("");
                    }
                });
            }
        });
        tools.addView(schedBtn);
        tools.addView(pollBtn);

        LinearLayout bar = Ui.row(a);
        bar.setBackgroundColor(Ui.PANEL);
        Ui.pad(bar, a, 10, 6, 10, 10);

        composer = Ui.input(a, "Message #" + spaceName);
        composer.setMaxLines(4);
        if (typingHelper != null) typingHelper.attachComposer(composer);
        clearDraftBtn = Ui.button(a, "Clear", Ui.FIELD, Ui.MUTED);
        clearDraftBtn.setTextSize(11f);
        Ui.pad(clearDraftBtn, a, 8, 6, 8, 6);
        clearDraftBtn.setContentDescription("Clear saved draft");
        clearDraftBtn.setVisibility(View.GONE);
        clearDraftBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                composer.setText("");
                Session.clearDraft(a, currentDraftKey());
                clearDraftBtn.setVisibility(View.GONE);
                a.toast("Draft cleared.");
            }
        });
        restoreCurrentDraft();
        composer.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            public void onTextChanged(CharSequence s, int start, int before, int count) { }
            public void afterTextChanged(android.text.Editable s) {
                String text = s == null ? "" : s.toString();
                if (clearDraftBtn != null) {
                    clearDraftBtn.setVisibility(text.trim().length() > 0 ? View.VISIBLE : View.GONE);
                }
                Session.saveDraft(a, currentDraftKey(), text);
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
        loadTempConvs();
        startStreamAndPoll();

        paintHeaderIcon();
        a.api.exec("GET", "/api/status", null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                JSONObject space = body.optJSONObject("space");
                if (space != null) iconUrl = space.optString("iconUrl", "");
                JSONObject member = body.optJSONObject("member");
                if (member != null) myRole = member.optString("role", myRole);
                paintHeaderIcon();
            }

            public void fail(String message, int status) { }
        });

        return root;
    }

    private void startStreamAndPoll() {
        if (stopped) return;
        if (live != null) live.stop();
        if (activeTempConv != null) {
            final long convId = activeTempConv.optLong("id", 0);
            live = a.api.stream(new Api.PathSource() {
                public String path() {
                    return "/api/temp-conversations/" + convId + "/events"
                            + (lastId > 0 ? "?after=" + lastId : "?after=0")
                            + (since > 0 ? "&since=" + since : "");
                }
            }, slug, new Api.StreamLine() {
                public void line(JSONObject event) {
                    if (stopped || activeTempConv == null || activeTempConv.optLong("id", 0) != convId) return;
                    String type = event.optString("type", "");
                    if ("typing".equals(type)) {
                        typingHelper.applySnapshot(event.optJSONArray("typists"));
                        return;
                    }
                    if ("expired".equals(type)) {
                        handleTempExpired("This Temporary Conversation has expired.");
                        return;
                    }
                    if ("temp_feed".equals(type)) {
                        applyTempFeed(event.optJSONObject("data"));
                    }
                }
            });
        } else {
            live = a.api.stream(new Api.PathSource() {
                public String path() {
                    return "/api/events" + (lastId > 0 ? "?after=" + lastId : "?after=0")
                            + (since > 0 ? "&since=" + since : "");
                }
            }, slug, new Api.StreamLine() {
                public void line(JSONObject event) {
                    if (stopped || activeTempConv != null) return;
                    String type = event.optString("type", "");
                    if ("typing".equals(type)) {
                        typingHelper.applySnapshot(event.optJSONArray("typists"));
                        return;
                    }
                    if (!"feed".equals(type)) return;
                    JSONObject data = event.optJSONObject("data");
                    if (data != null) applyFeedData(data);
                }
            });
        }
        if (poll != null) a.handler().removeCallbacks(poll);
        poll = new Runnable() {
            public void run() {
                if (stopped) return;
                load();
                loadTempConvs();
                a.handler().postDelayed(poll, 12000);
            }
        };
        a.handler().postDelayed(poll, 12000);
    }

    public void pause() {
        if (typingHelper != null) typingHelper.clearOutgoing();
        if (live != null) {
            live.stop();
            live = null;
        }
        if (poll != null) a.handler().removeCallbacks(poll);
        if (tempTick != null) a.handler().removeCallbacks(tempTick);
    }

    public void resume() {
        if (stopped) return;
        load();
        loadTempConvs();
        startStreamAndPoll();
        if (activeTempConv != null) startTempTimer();
    }

    private void paintHeaderIcon() {
        if (iconHost == null) return;
        iconHost.removeAllViews();
        iconHost.addView(Ui.spaceAvatarView(a, a.session, spaceName, iconUrl, 54));
        boolean clickable = iconUrl.length() > 0;
        iconHost.setClickable(clickable);
        iconHost.setFocusable(clickable);
        iconHost.setContentDescription(clickable ? "View " + spaceName + " picture" : spaceName + " icon");
        iconHost.setOnClickListener(clickable ? new View.OnClickListener() {
            public void onClick(View view) {
                Ui.showPicture(a, spaceName, iconUrl);
            }
        } : null);
    }

    private void load() {
        if (loading || stopped || anchored) return;
        if (initialTempConvId == 0 && initialJumpMsgId > 0) {
            long target = initialJumpMsgId;
            initialJumpMsgId = 0L;
            jumpToSpaceMessage(target);
            return;
        }
        loading = true;
        final int seq = loadSeq;
        if (activeTempConv != null) {
            final long convId = activeTempConv.optLong("id", 0);
            String path = "/api/temp-conversations/" + convId + "/messages"
                    + (lastId > 0 ? "?after=" + lastId : "?after=0")
                    + (since > 0 ? "&since=" + since : "");
            a.api.exec("GET", path, null, slug, new Api.Done() {
                public void ok(JSONObject body) {
                    if (stopped || seq != loadSeq || activeTempConv == null
                            || activeTempConv.optLong("id", 0) != convId) return;
                    loading = false;
                    hideNetBannerIfClear();
                    applyTempFeed(body);
                }

                public void fail(String message, int status) {
                    if (seq != loadSeq) return;
                    loading = false;
                    showNetError(status == 0 ? "Offline — reconnecting when back online" : message);
                    if (status == 410 && activeTempConv != null) {
                        handleTempExpired(message);
                        return;
                    }
                    if (pager.isEmpty()) pager.showNotice(message);
                }
            });
            return;
        }
        String path = "/api/feed" + (lastId > 0 ? "?after=" + lastId : "?after=0")
                + (since > 0 ? "&since=" + since : "");
        a.api.exec("GET", path, null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped || seq != loadSeq || activeTempConv != null) return;
                loading = false;
                hideNetBannerIfClear();
                applyFeedData(body);
            }

            public void fail(String message, int status) {
                if (seq != loadSeq) return;
                loading = false;
                showNetError(status == 0 ? "Offline — reconnecting when back online" : message);
                if (pager.isEmpty()) pager.showNotice(message);
            }
        });
    }

    private void applyFeedData(JSONObject body) {
        if (stopped || body == null || activeTempConv != null) return;
        JSONObject you = body.optJSONObject("you");
        if (you != null) {
            myUserId = you.optInt("id", myUserId);
            myRole = you.optString("role", myRole);
        }
        JSONObject liveSpace = body.optJSONObject("space");
        if (liveSpace != null) {
            String nextName = liveSpace.optString("name", "");
            if (nextName.length() > 0 && !nextName.equals(spaceName)) {
                spaceName = nextName;
                if (titleView != null) titleView.setText(nextName);
                if (composer != null && activeTempConv == null) composer.setHint("Message #" + nextName);
            }
            String nextIcon = liveSpace.optString("iconUrl", "");
            if (!nextIcon.equals(iconUrl)) {
                iconUrl = nextIcon;
                DataCache.updateSpaceIcon(a.session, slug, iconUrl);
                paintHeaderIcon();
            }
        }
        JSONArray nextMembers = body.optJSONArray("members");
        if (nextMembers != null) {
            members = nextMembers;
            DataCache.putArray(a.session, "members:" + slug, members);
            subtitle.setText(slug + " · " + members.length()
                    + (members.length() == 1 ? " member" : " members"));
        }

        boolean needsRebuild = false;
        boolean addedNew = false;
        boolean history = body.has("hasMore");
        boolean merging = reloadingHistory;
        reloadingHistory = false;

        JSONArray msgs = body.optJSONArray("messages");
        if (history) {
            if (msgs != null && msgs.length() > 0) {
                long minRecent = msgs.optJSONObject(0) == null ? 0 : msgs.optJSONObject(0).optLong("id", 0);
                if (minRecent > 0) recentReactionFloorId = minRecent;
            }
            if (merging) {
                pager.mergeLatest(msgs == null ? new JSONArray() : msgs, body.optBoolean("hasMore", false));
            } else {
                // A full history response replaces the thread and allows paging
                // back through older pages.
                pager.setMessages(msgs == null ? new JSONArray() : msgs, body.optBoolean("hasMore", false));
            }
            if (msgs != null) {
                for (int i = 0; i < msgs.length(); i += 1) {
                    JSONObject m = msgs.optJSONObject(i);
                    if (m != null) lastId = Math.max(lastId, m.optLong("id", 0));
                }
            }
            addedNew = pager.messages().size() > 0 && !merging;
        } else if (msgs != null) {
            long newestLoaded = pager.newestId();
            boolean incomingChime = false;
            for (int i = 0; i < msgs.length(); i += 1) {
                JSONObject m = msgs.optJSONObject(i);
                if (m == null) continue;
                long id = m.optLong("id", 0);
                if (id <= newestLoaded) continue;
                lastId = Math.max(lastId, id);
                String cid = m.optString("clientId", "");
                if (cid.length() > 0) pager.removePending(cid);
                if (!m.optBoolean("mine", false) && m.optInt("user_id", 0) != myUserId
                        && Session.shouldAlertSpaceMessage(a, slug, m.optString("body", ""), a.session.displayName())) {
                    incomingChime = true;
                }
                addedNew = true;
            }
            if (addedNew) pager.append(msgs);
            if (incomingChime) TonePlayer.play(a, a.session, true);
        }

        JSONArray changed = body.optJSONArray("changed");
        if (changed != null && changed.length() > 0) {
            for (int i = 0; i < changed.length(); i += 1) {
                JSONObject c = changed.optJSONObject(i);
                if (c == null) continue;
                long cid = c.optLong("id", 0);
                boolean del = c.optBoolean("deleted", false) || c.optLong("deleted_at", 0) > 0;
                for (int j = pager.messages().size() - 1; j >= 0; j -= 1) {
                    JSONObject existing = pager.messages().get(j);
                    if (existing.optLong("id", 0) != cid) continue;
                    if (del) {
                        pager.messages().remove(j);
                        needsRebuild = true;
                    } else {
                        String nb = c.optString("body", "");
                        long ne = c.optLong("edited_at", 0);
                        JSONArray nm = c.optJSONArray("media");
                        boolean mediaChanged = nm != null
                                && !nm.toString().equals(String.valueOf(existing.optJSONArray("media")));
                        if (!nb.equals(existing.optString("body", ""))
                                || ne != existing.optLong("edited_at", 0)
                                || mediaChanged) {
                            try {
                                existing.put("body", nb);
                                existing.put("edited_at", ne);
                                if (nm != null) existing.put("media", nm);
                            } catch (Exception ignored) { }
                            needsRebuild = true;
                        }
                    }
                }
            }
        }

        JSONObject reactions = body.optJSONObject("reactions");
        if (reactions != null) {
            String sig = reactions.toString();
            if (!sig.equals(lastReactSig) || merging) {
                lastReactSig = sig;
                java.util.Set<Long> updatedRecent = new java.util.HashSet<Long>();
                java.util.Iterator<String> keys = reactions.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    try {
                        long mid = Long.parseLong(k);
                        updatedRecent.add(mid);
                        reactionsMap.put(mid, reactions.optJSONArray(k));
                    } catch (Exception ignored) { }
                }
                for (JSONObject m : pager.messages()) {
                    long mid = m.optLong("id", 0);
                    if (updatedRecent.contains(mid)) {
                        try { m.put("reactions", reactionsMap.get(mid)); } catch (Exception ignored) { }
                    } else if (recentReactionFloorId == 0 || mid >= recentReactionFloorId) {
                        reactionsMap.remove(mid);
                        try { m.put("reactions", new JSONArray()); } catch (Exception ignored) { }
                    }
                }
                needsRebuild = true;
            }
        }

        JSONObject polls = body.optJSONObject("polls");
        if (polls != null) {
            String pSig = polls.toString();
            if (!pSig.equals(lastPollSig)) {
                lastPollSig = pSig;
                pollsMap.clear();
                java.util.Iterator<String> pkeys = polls.keys();
                while (pkeys.hasNext()) {
                    String k = pkeys.next();
                    try {
                        pollsMap.put(Long.parseLong(k), polls.optJSONObject(k));
                    } catch (Exception ignored) { }
                }
                for (JSONObject m : pager.messages()) {
                    long pid = m.optLong("poll_id", 0);
                    if (pid > 0 && pollsMap.containsKey(pid)) {
                        try { m.put("poll", pollsMap.get(pid)); } catch (Exception ignored) { }
                    }
                }
                needsRebuild = true;
            }
        }

        JSONArray feedTemp = body.optJSONArray("tempConversations");
        if (feedTemp != null) {
            tempConvs = feedTemp;
            renderTempBar();
        }
        if (body.has("pulses")) {
            JSONArray nextPulses = body.optJSONArray("pulses");
            pulses = nextPulses == null ? new JSONArray() : nextPulses;
            renderPulseBar();
        }
        if (body.has("pinned")) {
            JSONArray nextPinned = body.optJSONArray("pinned");
            pinnedMessages = nextPinned == null ? new JSONArray() : nextPinned;
            renderPinnedBar();
        }

        long nextSince = body.optLong("now", 0);
        if (nextSince > 0) since = nextSince;

        if (needsRebuild) pager.repaint(false);

        if (addedNew && lastId > 0) {
            JSONObject readBody = new JSONObject();
            try { readBody.put("lastId", lastId); } catch (Exception ignored) { }
            a.api.exec("POST", "/api/spaces/" + slug + "/read", readBody, null, null);
        }
    }

    /** One server page above the oldest message held; the pager owns the merge. */
    private void loadOlderPage(final long beforeId, final ThreadPager.Reply reply) {
        String path = activeTempConv != null
                ? "/api/temp-conversations/" + activeTempConv.optLong("id", 0) + "/messages?before=" + beforeId
                : "/api/feed?before=" + beforeId;
        a.api.exec("GET", path, null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped) return;
                JSONArray msgs = body.optJSONArray("messages");
                JSONObject reactions = body.optJSONObject("reactions");
                if (msgs != null && reactions != null) {
                    for (int i = 0; i < msgs.length(); i += 1) {
                        JSONObject m = msgs.optJSONObject(i);
                        if (m == null) continue;
                        long mid = m.optLong("id", 0);
                        JSONArray r = reactions.optJSONArray(String.valueOf(mid));
                        if (r != null) {
                            reactionsMap.put(mid, r);
                            try { m.put("reactions", r); } catch (Exception ignored) { }
                        }
                    }
                }
                reply.done(msgs, body.optBoolean("hasMore", false));
            }

            public void fail(String message, int status) {
                if (!stopped) reply.failed();
            }
        });
    }

    private View bubble(final JSONObject message) {
        final long id = message.optLong("id", 0);
        int authorId = message.optInt("user_id", 0);
        boolean mine = message.optBoolean("mine", myUserId > 0 && authorId == myUserId);
        String author = message.optString("name", "Someone");
        String text = message.optString("body", "");
        JSONArray media = message.optJSONArray("media");
        boolean hasMedia = media != null && media.length() > 0;
        long at = message.optLong("created_at", 0);

        LinearLayout row = Ui.row(a);
        row.setGravity(mine ? Gravity.END : Gravity.START);
        LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowParams.bottomMargin = Ui.dp(a, Ui.COMPACT ? 3 : 6);
        row.setLayoutParams(rowParams);

        LinearLayout bubble = Ui.col(a);
        bubble.setBackground(Ui.round(mine ? Ui.MINE : Ui.BUBBLE, Ui.dp(a, 14)));
        Ui.pad(bubble, a, 12, Ui.COMPACT ? 6 : 9, 12, Ui.COMPACT ? 5 : 7);

        if (!mine) {
            final String authorAccount = message.optString("accountId", "");
            TextView name = Ui.bold(a, author, 12f, colorOf(message.optString("color", ""), author));
            name.setPadding(0, 0, 0, Ui.dp(a, 2));
            name.setClickable(true);
            name.setFocusable(true);
            name.setContentDescription("View profile for " + author);
            name.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    ProfileDialog.show(a, authorAccount, author);
                }
            });
            bubble.addView(name);
        }

        final JSONObject pollObj = message.optJSONObject("poll");
        if (pollObj != null) {
            bubble.addView(pollCardView(message, pollObj));
        } else {
            if (text.length() > 0 || !hasMedia) {
                int fg = mine ? 0xFFFFFFFF : Ui.TEXT;
                String shown = text.length() == 0 ? "Attachment" : text;
                TextView body = Ui.text(a, shown, 14.5f, fg);
                body.setAutoLinkMask(Linkify.WEB_URLS);
                body.setLinkTextColor(mine ? 0xFFE3DCFF : Ui.ACCENT);
                body.setText(shown);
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
        }

        JSONObject reply = message.optJSONObject("reply");
        if (reply != null) {
            final long replyTargetId = reply.optLong("id", 0);
            String replyName = Ui.cleanName(reply.optString("name", ""), "Message");
            TextView quote = Ui.text(a, "↩ " + replyName + ": " + reply.optString("body", ""),
                    10.5f, mine ? 0xFFE6E0FF : Ui.ACCENT);
            quote.setPadding(0, Ui.dp(a, 3), 0, Ui.dp(a, 3));
            if (replyTargetId > 0) {
                quote.setClickable(true);
                quote.setFocusable(true);
                quote.setContentDescription("Jump to replied message");
                quote.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (pager == null || !pager.scrollToMessage(replyTargetId)) {
                            a.toast("Original message isn't loaded yet — scroll up to load older history.");
                        }
                    }
                });
            }
            bubble.addView(quote);
        }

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
                        if (id <= 0) return;
                        if (activeTempConv != null) toggleReaction(id, message, emoji);
                        else showReactors(id, emoji);
                    }
                });
                chips.addView(chip, chipParams);
            }
            bubble.addView(chips);
        }

        LinearLayout meta = Ui.row(a);
        meta.setGravity(Gravity.END);
        TextView time = Ui.text(a, Ui.clock(at), 10f, mine ? 0xFFD8D2FF : Ui.MUTED);
        meta.addView(time);
        if (message.optLong("edited_at", 0) > 0) {
            TextView edited = Ui.text(a, " · edited", 10f, mine ? 0xFFD8D2FF : Ui.MUTED);
            meta.addView(edited);
        }
        meta.setPadding(0, Ui.dp(a, 2), 0, 0);
        bubble.addView(meta);

        if (!mine) {
            View face = Ui.avatarView(a, a.session, author, message.optString("avatarUrl", ""), 30);
            LinearLayout.LayoutParams faceParams = new LinearLayout.LayoutParams(
                    Ui.dp(a, 30), Ui.dp(a, 30));
            faceParams.rightMargin = Ui.dp(a, 8);
            face.setClickable(true);
            face.setFocusable(true);
            face.setContentDescription("View profile for " + author);
            face.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    ProfileDialog.show(a, message.optString("accountId", ""), author);
                }
            });
            row.addView(face, faceParams);
        }

        if (id > 0) {
            bubble.setFocusable(true);
            String descText = pollObj != null ? "Poll: " + pollObj.optString("question", "Poll") : text;
            bubble.setContentDescription((mine ? "You" : author) + ": " + descText
                    + (message.optLong("edited_at", 0) > 0 ? ", edited" : "") + ", " + Ui.clock(at));
            bubble.setOnLongClickListener(new View.OnLongClickListener() {
                public boolean onLongClick(View view) {
                    messageMenu(id, message);
                    return true;
                }
            });
        }

        row.addView(bubble);
        return row;
    }

    private int colorOf(String raw, String seed) {
        try {
            return Color.parseColor(raw);
        } catch (Exception error) {
            return Ui.colorFor(seed);
        }
    }

    /** Desktop-equivalent actions for any message, filtered by permission. */
    private void messageMenu(final long id, final JSONObject message) {
        final String body = message.optString("body", "");
        final boolean mine = message.optBoolean("mine", false)
                || (myUserId > 0 && message.optInt("user_id", 0) == myUserId);
        final boolean moderator = "owner".equals(myRole) || "admin".equals(myRole);
        final boolean pinned = message.optLong("pinned_at", 0) > 0;
        final boolean inTemp = activeTempConv != null;
        final boolean isPoll = message.optJSONObject("poll") != null;
        java.util.ArrayList<Menus.Item> items = new java.util.ArrayList<Menus.Item>();

        items.add(Menus.item("↩", "Reply", new Runnable() {
            public void run() { startReply(id, message); }
        }));
        items.add(Menus.item("🔖", "Save message", new Runnable() {
            public void run() {
                SavedDialog.saveMessage(a, inTemp ? "temp" : "space", slug, 0,
                        inTemp ? activeTempConv.optLong("id", 0) : 0L, id);
            }
        }));
        items.add(Menus.item("⏰", "Remind me", new Runnable() {
            public void run() {
                RemindersDialog.create(a, inTemp ? "temp" : "space", slug, 0,
                        inTemp ? activeTempConv.optLong("id", 0) : 0L, id, body);
            }
        }));
        if (body.length() > 0 || isPoll) {
            final String copyVal = isPoll ? message.optJSONObject("poll").optString("question", "") : body;
            items.add(Menus.item("⧉", "Copy text", new Runnable() {
                public void run() {
                    ClipboardManager clipboard = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                    clipboard.setPrimaryClip(ClipData.newPlainText("Cove message", copyVal));
                    a.toast("Message copied.");
                }
            }));
        }
        if (!inTemp && moderator) {
            items.add(Menus.item("📌", pinned ? "Unpin message" : "Pin message", new Runnable() {
                public void run() { togglePin(id, pinned); }
            }));
        }
        if (mine && !isPoll) {
            items.add(Menus.item("✎", "Edit message", new Runnable() {
                public void run() { editMessage(id, body, message); }
            }));
        }
        long createdAt = message.optLong("created_at", 0);
        boolean canDelete = moderator || (mine && (inTemp || createdAt <= 0
                || System.currentTimeMillis() - createdAt < 24L * 60L * 60L * 1000L));
        if (canDelete) {
            items.add(Menus.danger("🗑", mine ? "Delete message" : "Delete for everyone",
                    new Runnable() {
                        public void run() { deleteMessage(id); }
                    }));
        }

        java.util.List<String> quick = java.util.Arrays.asList(
                "👍", "❤️", "😂", "🔥", "😮", "😢", "🎉");
        Menus.show(a, "Message", message.optString("name", ""),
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

    private void startReply(long id, JSONObject message) {
        replyToId = id;
        replyToName = message.optBoolean("mine", false) ? "You"
                : Ui.cleanName(message.optString("name", ""), "Cove user");
        replyToBody = message.optString("body", "");
        if (replyPreview != null) {
            replyPreview.setText("↩ " + replyToName + ": " + replyToBody);
            replyPreview.setContentDescription("Replying to " + replyToName + ". Double tap to cancel.");
            replyPreview.setVisibility(View.VISIBLE);
        }
        composer.requestFocus();
    }

    private void clearReply() {
        replyToId = 0;
        replyToName = "";
        replyToBody = "";
        if (replyPreview != null) replyPreview.setVisibility(View.GONE);
    }

    private void showReactors(long id, String emoji) {
        a.api.exec("GET", "/api/messages/" + id + "/reactions?emoji=" + Reactors.query(emoji),
                null, slug, new Api.Done() {
                    public void ok(JSONObject body) { Reactors.show(a, body.optString("emoji", ""), body); }
                    public void fail(String message, int status) { a.toast(message); }
                });
    }

    private java.util.Set<String> mineReactions(JSONObject message) {
        java.util.Set<String> mine = new java.util.HashSet<String>();
        JSONArray reactions = message.optJSONArray("reactions");
        for (int i = 0; reactions != null && i < reactions.length(); i += 1) {
            JSONObject reaction = reactions.optJSONObject(i);
            if (reaction != null && reaction.optBoolean("mine", false)) {
                mine.add(reaction.optString("emoji", ""));
            }
        }
        return mine;
    }

    private void toggleReaction(final long id, final JSONObject message, String emoji) {
        JSONObject payload = new JSONObject();
        try { payload.put("emoji", emoji); } catch (Exception ignored) { }
        String endpoint = activeTempConv != null
                ? "/api/temp-conversations/" + activeTempConv.optLong("id", 0) + "/messages/" + id + "/reactions"
                : "/api/messages/" + id + "/reactions";
        a.api.exec("POST", endpoint, payload, slug, new Api.Done() {
            public void ok(JSONObject body) {
                JSONArray updated = body.optJSONArray("reactions");
                if (updated != null && pager != null) {
                    reactionsMap.put(id, updated);
                    try { message.put("reactions", updated); } catch (Exception ignored) { }
                    pager.repaint(false);
                } else {
                    reloadAll();
                }
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void togglePin(long id, boolean pinned) {
        JSONObject payload = new JSONObject();
        try { payload.put("pinned", !pinned); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/messages/" + id + "/pin", payload, slug, new Api.Done() {
            public void ok(JSONObject body) { reloadAll(); }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void editMessage(final long id, String currentBody, final JSONObject localMsg) {
        final EditText input = Ui.input(a, "New text");
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        input.setText(currentBody);
        input.setSelection(input.getText().length());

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
                        try {
                            payload.put("body", next);
                        } catch (Exception ignored) { }
                        String endpoint = activeTempConv != null
                                ? "/api/temp-conversations/" + activeTempConv.optLong("id", 0) + "/messages/" + id
                                : "/api/messages/" + id;
                        a.api.exec("PATCH", endpoint, payload, slug, new Api.Done() {
                            public void ok(JSONObject body) {
                                JSONObject updated = body.optJSONObject("message");
                                if (updated != null) {
                                    try {
                                        localMsg.put("body", updated.optString("body", ""));
                                        localMsg.put("edited_at", updated.opt("edited_at"));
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

    private void deleteMessage(final long id) {
        new AlertDialog.Builder(a)
                .setTitle("Delete this message?")
                .setMessage("It disappears for everyone in the space.")
                .setPositiveButton("Delete", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        String endpoint = activeTempConv != null
                                ? "/api/temp-conversations/" + activeTempConv.optLong("id", 0) + "/messages/" + id
                                : "/api/messages/" + id;
                        a.api.exec("DELETE", endpoint, null, slug, new Api.Done() {
                            public void ok(JSONObject body) {
                                reloadAll();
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

    private void reloadAll() {
        loadSeq += 1;
        loading = false;
        reloadingHistory = !pager.messages().isEmpty();
        lastId = 0;
        since = 0;
        lastReactSig = "";
        lastPollSig = "";
        if (!reloadingHistory) pager.reset();
        load();
    }

    private void insertEmoji(String emoji) {
        if (composer == null || emoji == null) return;
        int start = Math.max(0, composer.getSelectionStart());
        int end = Math.max(0, composer.getSelectionEnd());
        composer.getText().replace(Math.min(start, end), Math.max(start, end), emoji);
    }

    private void pickAndUpload() {
        if (activeTempConv != null) return;
        if (pendingMedia.size() >= 10) {
            a.toast("Maximum 10 attachments per message.");
            return;
        }
        a.pickAttachment(new MainActivity.FilePick() {
            public void picked(final String name, final String type, final byte[] bytes) {
                if (stopped || activeTempConv != null) return;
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
        a.api.upload("/api/files?space=" + slug, bytes, type, name, new Api.Done() {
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

    private void renderPinnedBar() {
        if (pinnedBar == null || pinnedSummary == null) return;
        if (activeTempConv != null || pinnedMessages == null || pinnedMessages.length() == 0) {
            pinnedBar.setVisibility(View.GONE);
            return;
        }
        pinnedBar.setVisibility(View.VISIBLE);
        int count = pinnedMessages.length();
        JSONObject latest = pinnedMessages.optJSONObject(count - 1);
        String who = latest == null ? "" : Ui.cleanName(latest.optString("name", ""), "");
        String snippet = latest == null ? "" : latest.optString("body", "").trim();
        if (snippet.length() == 0 && latest != null && latest.optJSONObject("poll") != null) {
            snippet = "Poll: " + latest.optJSONObject("poll").optString("question", "");
        }
        if (snippet.length() == 0) snippet = "Attachment";
        pinnedSummary.setText("📌 " + count + " pinned" + (who.length() > 0 ? " · " + who + ": " + snippet : ""));
        pinnedBar.setContentDescription("View " + count + " pinned messages");
    }

    private void openPinnedDialog() {
        if (pinnedMessages == null || pinnedMessages.length() == 0) {
            a.toast("No pinned messages yet.");
            return;
        }
        final boolean moderator = "owner".equals(myRole) || "admin".equals(myRole);
        final android.app.Dialog[] pinnedDlgRef = new android.app.Dialog[1];
        LinearLayout panel = Ui.col(a);
        panel.setBackgroundColor(Ui.BG);
        Ui.pad(panel, a, 16, 10, 16, 10);
        ScrollView list = new ScrollView(a);
        LinearLayout rows = Ui.col(a);
        list.addView(rows);
        for (int i = 0; i < pinnedMessages.length(); i += 1) {
            final JSONObject msg = pinnedMessages.optJSONObject(i);
            if (msg == null) continue;
            final long mid = msg.optLong("id", 0);
            LinearLayout card = Ui.col(a);
            card.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 12)));
            Ui.pad(card, a, 12, 10, 12, 10);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.bottomMargin = Ui.dp(a, 8);
            card.addView(Ui.bold(a, Ui.cleanName(msg.optString("name", ""), "Member")
                    + " · " + Ui.clock(msg.optLong("created_at", 0)), 12f, Ui.ACCENT));
            String body = msg.optString("body", "").trim();
            if (body.length() == 0 && msg.optJSONObject("poll") != null) {
                body = "Poll: " + msg.optJSONObject("poll").optString("question", "");
            }
            if (body.length() == 0) body = "Attachment";
            TextView tv = Ui.text(a, body, 13.5f, Ui.TEXT);
            tv.setPadding(0, Ui.dp(a, 4), 0, Ui.dp(a, 4));
            card.addView(tv);
            if (mid > 0) {
                card.setClickable(true);
                card.setFocusable(true);
                card.setContentDescription("Jump to pinned message");
                card.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (pinnedDlgRef[0] != null) pinnedDlgRef[0].dismiss();
                        if (activeTempConv != null) {
                            a.toast("Switch back to the main space to jump to pinned messages.");
                            return;
                        }
                        if (pager == null || !pager.scrollToMessage(mid)) {
                            a.toast("Message isn't loaded yet — scroll up to load older history.");
                        }
                    }
                });
            }
            if (moderator && mid > 0) {
                TextView unpin = Ui.text(a, "Unpin", 12f, Ui.DANGER);
                Ui.minTouchTarget(unpin, a);
                unpin.setGravity(Gravity.CENTER_VERTICAL);
                unpin.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (pinnedDlgRef[0] != null) pinnedDlgRef[0].dismiss();
                        togglePin(mid, true);
                    }
                });
                card.addView(unpin);
            }
            rows.addView(card, cp);
        }
        panel.addView(list, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 320)));
        pinnedDlgRef[0] = new AlertDialog.Builder(a)
                .setTitle("Pinned messages")
                .setView(panel)
                .setPositiveButton("Close", null)
                .show();
    }

    private void sendMessage() {
        if (typingHelper != null) typingHelper.clearOutgoing();
        final String text = composer.getText().toString().trim();
        final boolean canMedia = !pendingMedia.isEmpty();
        if (text.length() == 0 && !canMedia) return;
        if (activeTempConv == null && uploadingMedia > 0) {
            a.toast("Wait for uploads to finish.");
            return;
        }
        composer.setText("");
        Session.clearDraft(a, currentDraftKey());
        if (clearDraftBtn != null) clearDraftBtn.setVisibility(View.GONE);
        final JSONArray mediaArr = new JSONArray();
        if (canMedia) {
            for (JSONObject m : pendingMedia) mediaArr.put(m);
            pendingMedia.clear();
            renderAttachStrip();
        }

        final String clientId = java.util.UUID.randomUUID().toString();
        JSONObject optimistic = new JSONObject();
        try {
            optimistic.put("body", text);
            optimistic.put("name", "You");
            optimistic.put("mine", true);
            optimistic.put("clientId", clientId);
            optimistic.put("created_at", System.currentTimeMillis());
            if (mediaArr.length() > 0) optimistic.put("media", mediaArr);
        } catch (Exception ignored) { }
        pager.addPending(clientId, bubble(optimistic));

        JSONObject payload = new JSONObject();
        try {
            payload.put("body", text);
            payload.put("clientId", clientId);
            if (mediaArr.length() > 0) payload.put("media", mediaArr);
            if (replyToId > 0) payload.put("replyTo", replyToId);
        } catch (Exception ignored) { }
        sendQueue.add(payload);
        clearReply();
        pumpSendQueue();
    }

    /** One POST at a time keeps confirmed message ids in the order they were sent. */
    private void pumpSendQueue() {
        if (sending || stopped) return;
        final JSONObject payload = sendQueue.poll();
        if (payload == null) {
            send.setEnabled(true);
            return;
        }
        sending = true;
        send.setEnabled(false);
        final String clientId = payload.optString("clientId", "");
        String endpoint = activeTempConv != null
                ? "/api/temp-conversations/" + activeTempConv.optLong("id", 0) + "/messages"
                : "/api/messages";
        a.api.exec("POST", endpoint, payload, slug, new Api.Done() {
            public void ok(JSONObject body) {
                removePending(clientId);
                sending = false;
                hideNetBannerIfClear();
                load();
                pumpSendQueue();
            }

            public void fail(String message, int status) {
                sending = false;
                if (status == 410 && activeTempConv != null) {
                    removePending(clientId);
                    handleTempExpired(message);
                    pumpSendQueue();
                    return;
                }
                if (status == 0 || status >= 500 || status == 408 || status == 429) {
                    failedSends.add(payload);
                    showNetError("⚠ Couldn't send (" + failedSends.size() + " pending) — Tap to retry");
                    a.handler().postDelayed(new Runnable() {
                        public void run() {
                            if (!stopped && !failedSends.isEmpty()) retryFailedSends();
                        }
                    }, 3500);
                } else {
                    removePending(clientId);
                    if (composer.getText().toString().trim().length() == 0) composer.setText(payload.optString("body", ""));
                    a.toast(message);
                }
                pumpSendQueue();
            }
        });
    }

    private void removePending(String clientId) {
        if (pager != null) pager.removePending(clientId);
    }

    private void openMenu() {
        final boolean owner = "owner".equals(myRole);
        final boolean manage = owner || "admin".equals(myRole);
        java.util.ArrayList<Menus.Item> items = new java.util.ArrayList<Menus.Item>();
        items.add(Menus.item("🔍", "Search messages", new Runnable() {
            public void run() { openSearch(); }
        }));
        items.add(Menus.item("⚡", "Space Pulse", new Runnable() {
            public void run() { openPulseDialog(); }
        }));
        items.add(Menus.item("📅", "Space Events", new Runnable() {
            public void run() { SpaceEventsDialog.show(a, slug, spaceName, myRole); }
        }));
        items.add(Menus.item("⏰", "Reminders", new Runnable() {
            public void run() { RemindersDialog.show(a); }
        }));
        items.add(Menus.item("🔖", "Saved messages", new Runnable() {
            public void run() { SavedDialog.show(a); }
        }));
        items.add(Menus.item("⏳", "Temporary Conversation", new Runnable() {
            public void run() { openTempConvDialog(); }
        }));
        items.add(Menus.item("🔗", "Share space", new Runnable() {
            public void run() { openShareDialog(); }
        }));
        items.add(Menus.item("👥", "Members", new Runnable() {
            public void run() { showMembers(); }
        }));
        items.add(Menus.item("📌", "Pin / unpin space", new Runnable() {
            public void run() { togglePin(); }
        }));
        items.add(Menus.item("🔔", "Notifications", new Runnable() {
            public void run() { showNotifications(); }
        }));
        items.add(Menus.item("✎", "Change display name", new Runnable() {
            public void run() { changeDisplayName(); }
        }));
        if (iconUrl.length() > 0) {
            items.add(Menus.item("🔍", "View space picture", new Runnable() {
                public void run() { Ui.showPicture(a, spaceName, iconUrl); }
            }));
        }
        if (owner) {
            items.add(Menus.item("✏", "Rename space", new Runnable() {
                public void run() { openRenameDialog(); }
            }));
        }
        if (manage) {
            items.add(Menus.item("👤", "Guest mode", new Runnable() {
                public void run() { openGuestModeDialog(); }
            }));
            items.add(Menus.item("🚫", "View banned users", new Runnable() {
                public void run() { openBannedDialog(); }
            }));
            items.add(Menus.item("🖼",
                    iconUrl.length() == 0 ? "Add space picture" : "Change space picture", new Runnable() {
                public void run() { changeIcon(); }
            }));
            if (iconUrl.length() > 0) {
                items.add(Menus.item("🗑", "Remove space picture", new Runnable() {
                    public void run() { removeIcon(); }
                }));
            }
        }
        if (!owner) {
            items.add(Menus.danger("↩", "Leave space", new Runnable() {
                public void run() { leave(); }
            }));
        } else {
            items.add(Menus.danger("🗑", "Delete space", new Runnable() {
                public void run() { deleteSpace(); }
            }));
        }
        Menus.show(a, spaceName, manage ? "Owner controls" : "Space member",
                items.toArray(new Menus.Item[0]));
    }

    private void openShareDialog() {
        final String inviteLink = a.session.baseUrl + "/s/" + slug;
        LinearLayout panel = Ui.col(a);
        Ui.pad(panel, a, 20, 12, 20, 8);
        panel.addView(Ui.bold(a, "Space ID", 12f, Ui.MUTED));
        panel.addView(Ui.text(a, slug, 15f, Ui.TEXT));
        TextView linkLbl = Ui.bold(a, "Invite link", 12f, Ui.MUTED);
        linkLbl.setPadding(0, Ui.dp(a, 12), 0, 2);
        panel.addView(linkLbl);
        panel.addView(Ui.text(a, inviteLink, 13f, Ui.ACCENT));

        new AlertDialog.Builder(a)
                .setTitle("Share " + spaceName)
                .setView(panel)
                .setPositiveButton("Copy link", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        ClipboardManager cm = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                        cm.setPrimaryClip(ClipData.newPlainText("Cove space invite", inviteLink));
                        a.toast("Invite link copied.");
                    }
                })
                .setNeutralButton("Share…", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        android.content.Intent share = new android.content.Intent(android.content.Intent.ACTION_SEND);
                        share.setType("text/plain");
                        share.putExtra(android.content.Intent.EXTRA_TEXT,
                                "Join " + spaceName + " on Cove: " + inviteLink);
                        a.startActivity(android.content.Intent.createChooser(share, "Share Space"));
                    }
                })
                .setNegativeButton("Close", null)
                .show();
    }

    private void openGuestModeDialog() {
        a.api.exec("GET", "/api/space/guest-access", null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                final boolean current = body.optBoolean("allowGuest", false);
                final android.widget.CheckBox check = new android.widget.CheckBox(a);
                check.setText("Allow guests to join with the space ID");
                check.setTextColor(Ui.TEXT);
                check.setChecked(current);
                Ui.pad(check, a, 16, 8, 16, 0);
                new AlertDialog.Builder(a)
                        .setTitle("Guest mode")
                        .setMessage("Guests can read and send messages in this space only. "
                                + "They can't open direct messages or other spaces.")
                        .setView(check)
                        .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int w) { saveGuestMode(check.isChecked()); }
                        })
                        .setNegativeButton("Cancel", null)
                        .show();
            }

            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void saveGuestMode(final boolean allow) {
        JSONObject payload = new JSONObject();
        try { payload.put("allowGuest", allow); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/space/guest-access", payload, slug, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast(body.optBoolean("allowGuest", allow) ? "Guest mode is on." : "Guest mode is off.");
            }

            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void openRenameDialog() {
        final EditText input = Ui.input(a, "Space name");
        input.setSingleLine(true);
        input.setText(spaceName);
        input.setSelection(spaceName.length());
        new AlertDialog.Builder(a)
                .setTitle("Rename space")
                .setView(input)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        String next = input.getText().toString().trim();
                        if (next.length() < 2) {
                            a.toast("The space name needs 2+ characters.");
                            return;
                        }
                        JSONObject payload = new JSONObject();
                        try { payload.put("name", next); } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/spaces/" + slug, payload, null, new Api.Done() {
                            public void ok(JSONObject body) {
                                JSONObject sp = body.optJSONObject("space");
                                String updated = sp == null ? next : sp.optString("name", next);
                                spaceName = updated;
                                if (titleView != null) titleView.setText(updated);
                                if (composer != null && activeTempConv == null) {
                                    composer.setHint("Message #" + updated);
                                }
                                a.toast("Space renamed.");
                            }
                            public void fail(String message, int status) { a.toast(message); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void togglePin() {
        a.api.exec("GET", "/api/spaces/mine", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                JSONArray list = body.optJSONArray("spaces");
                boolean pinned = false;
                for (int i = 0; list != null && i < list.length(); i += 1) {
                    JSONObject space = list.optJSONObject(i);
                    if (space != null && slug.equals(space.optString("id", ""))) {
                        pinned = space.optBoolean("pinned", false);
                    }
                }
                final boolean wasPinned = pinned;
                JSONObject payload = new JSONObject();
                try { payload.put("pinned", !wasPinned); } catch (Exception ignored) { }
                a.api.exec("POST", "/api/spaces/" + slug + "/pin", payload, null,
                        new Api.Done() {
                            public void ok(JSONObject result) {
                                a.toast(result.optBoolean("pinned", !wasPinned)
                                        ? "Space pinned." : "Space unpinned.");
                            }
                            public void fail(String message, int status) { a.toast(message); }
                        });
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void showNotifications() {
        final String[] levelValues = {"all", "mentions", "muted"};
        final String[] levelLabels = {"All messages", "Mentions only", "Muted"};
        final int[] picked = {0};
        String cur = Session.spaceLevel(a, slug);
        for (int i = 0; i < levelValues.length; i += 1) {
            if (levelValues[i].equals(cur)) picked[0] = i;
        }
        new AlertDialog.Builder(a)
                .setTitle("Notifications · " + spaceName)
                .setSingleChoiceItems(levelLabels, picked[0], new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        picked[0] = which;
                    }
                })
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        String lvl = levelValues[picked[0]];
                        boolean badgeOn = !"muted".equals(lvl);
                        boolean soundOn = "all".equals(lvl);
                        Session.setSpaceLevel(a, slug, lvl);
                        Session.setSpaceBadge(a, slug, badgeOn);
                        Session.setSpaceSound(a, slug, soundOn);
                        Session.setSpaceNotification(a, slug, badgeOn);
                        JSONObject prefPayload = new JSONObject();
                        try {
                            prefPayload.put("level", lvl);
                            prefPayload.put("badge", badgeOn);
                            prefPayload.put("sound", soundOn);
                        } catch (Exception ignored) { }
                        a.api.exec("PATCH", "/api/prefs/spaces/" + slug, prefPayload, null, null);
                        a.toast("Notification settings saved.");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void changeDisplayName() {
        final EditText input = Ui.input(a, "Your name in this space");
        input.setText(a.session.displayName());
        new AlertDialog.Builder(a)
                .setTitle("Display name in " + spaceName)
                .setView(input)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        String name = input.getText().toString().trim();
                        if (name.length() < 2) {
                            a.toast("Use at least 2 characters.");
                            return;
                        }
                        JSONObject payload = new JSONObject();
                        try { payload.put("displayName", name); } catch (Exception ignored) { }
                        a.api.exec("POST", "/api/spaces/" + slug + "/display-name", payload,
                                null, new Api.Done() {
                                    public void ok(JSONObject body) {
                                        a.toast("Display name changed in this space.");
                                        reloadAll();
                                    }
                                    public void fail(String message, int status) { a.toast(message); }
                                });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void changeIcon() {
        a.pickSpaceImage(new MainActivity.ImagePick() {
            public void picked(String type, byte[] bytes) {
                showIconPreview(type, bytes);
            }
        });
    }

    /** Shows the exact square that will be uploaded before anything is saved. */
    private void showIconPreview(final String type, final byte[] bytes) {
        final Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        if (bitmap == null) {
            a.toast("Couldn't preview that picture. Try another one.");
            return;
        }

        LinearLayout panel = Ui.col(a);
        Ui.pad(panel, a, 22, 10, 22, 4);
        ImageView preview = new ImageView(a);
        preview.setScaleType(ImageView.ScaleType.CENTER_CROP);
        preview.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 24)));
        preview.setClipToOutline(true);
        preview.setImageBitmap(bitmap);
        int size = Ui.dp(a, 220);
        LinearLayout.LayoutParams previewParams = new LinearLayout.LayoutParams(size, size);
        previewParams.gravity = Gravity.CENTER_HORIZONTAL;
        previewParams.bottomMargin = Ui.dp(a, 12);
        panel.addView(preview, previewParams);
        TextView note = Ui.text(a, "Preview — this is what every member will see. Saving replaces the current picture.",
                12.5f, Ui.MUTED);
        note.setGravity(Gravity.CENTER);
        panel.addView(note);

        AlertDialog.Builder builder = new AlertDialog.Builder(a)
                .setTitle("Space picture preview")
                .setView(panel)
                .setPositiveButton("Save picture", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        uploadIcon(type, bytes);
                    }
                })
                .setNegativeButton("Cancel", null);
        if (iconUrl.length() > 0) {
            builder.setNeutralButton("Remove", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface dialog, int which) {
                    removeIcon();
                }
            });
        }
        builder.show();
    }

    private void uploadIcon(String type, byte[] bytes) {
        a.api.upload("/api/spaces/" + slug + "/icon", bytes, type, new Api.Done() {
            public void ok(JSONObject body) {
                iconUrl = body.optString("iconUrl", "");
                DataCache.updateSpaceIcon(a.session, slug, iconUrl);
                paintHeaderIcon();
                a.toast("Space picture updated.");
            }

            public void fail(String message, int status) {
                a.toast(message);
            }
        });
    }

    private void removeIcon() {
        new AlertDialog.Builder(a)
                .setTitle("Remove space picture?")
                .setMessage("Every member will see the default placeholder.")
                .setPositiveButton("Remove", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.api.exec("DELETE", "/api/spaces/" + slug + "/icon", null, null,
                                new Api.Done() {
                                    public void ok(JSONObject body) {
                                        iconUrl = "";
                                        DataCache.updateSpaceIcon(a.session, slug, "");
                                        paintHeaderIcon();
                                        a.toast("Space picture removed.");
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

    private void showMembers() {
        if (members == null || members.length() == 0) {
            loadMembersThenShow();
            return;
        }
        LinearLayout panel = Ui.col(a);
        panel.setBackgroundColor(Ui.BG);
        Ui.pad(panel, a, 16, 8, 16, 8);
        panel.addView(Ui.bold(a, members.length()
                + (members.length() == 1 ? " member" : " members"), 13f, Ui.MUTED));

        ScrollView list = new ScrollView(a);
        LinearLayout rows = Ui.col(a);
        Ui.pad(rows, a, 0, 8, 0, 8);
        list.addView(rows);
        for (int i = 0; i < members.length(); i += 1) {
            JSONObject member = members.optJSONObject(i);
            if (member == null) continue;
            rows.addView(memberRow(member));
        }
        panel.addView(list, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 360)));

        new AlertDialog.Builder(a)
                .setTitle("Members")
                .setView(panel)
                .setPositiveButton("Close", null)
                .show();

        // Refresh counts and pictures for the next open without delaying this one.
        a.api.exec("GET", "/api/feed", null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                JSONArray fresh = body.optJSONArray("members");
                if (fresh == null) return;
                members = fresh;
                DataCache.putArray(a.session, "members:" + slug, fresh);
                subtitle.setText(slug + " · " + fresh.length()
                        + (fresh.length() == 1 ? " member" : " members"));
            }
            public void fail(String message, int status) { }
        });
    }

    private void loadMembersThenShow() {
        a.toast("Loading members…");
        a.api.exec("GET", "/api/feed", null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                members = body.optJSONArray("members");
                if (members == null) members = new JSONArray();
                DataCache.putArray(a.session, "members:" + slug, members);
                showMembers();
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private View memberRow(final JSONObject member) {
        final String name = member.optString("name", "Someone");
        final String role = member.optString("role", "member");
        final int memberId = member.optInt("id", 0);
        final String accountId = member.optString("accountId", "");
        boolean self = memberId == myUserId;

        LinearLayout row = Ui.row(a);
        Ui.pad(row, a, 8, 8, 8, 8);
        row.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.bottomMargin = Ui.dp(a, 6);
        row.setLayoutParams(params);

        row.addView(Ui.avatarView(a, a.session, name, member.optString("avatarUrl", ""), 36));
        LinearLayout info = Ui.col(a);
        LinearLayout.LayoutParams infoParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        infoParams.leftMargin = Ui.dp(a, 10);
        row.addView(info, infoParams);
        info.addView(Ui.text(a, name + (self ? " (you)" : ""), 14f, Ui.TEXT));
        String username = member.optString("username", "");
        if (Ui.badName(username)) username = "";
        String detail = (username.length() > 0 ? "@" + username + " · " : "")
                + role.substring(0, 1).toUpperCase() + role.substring(1);
        info.addView(Ui.text(a, detail,
                11.5f, "owner".equals(role) ? Ui.ACCENT : "admin".equals(role) ? Ui.OK : Ui.MUTED));

        row.setClickable(true);
        row.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                ProfileDialog.show(a, accountId, name);
            }
        });

        TextView more = Ui.text(a, "⋮", 20f, Ui.MUTED);
        more.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(more, a);
        more.setContentDescription("Actions for " + name);
        more.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openMemberActions(memberId, accountId, name, role);
            }
        });
        row.addView(more);
        return row;
    }

    private void openMemberActions(final int memberId, final String accountId,
                                   final String name, final String role) {
        final boolean owner = "owner".equals(myRole);
        final boolean moderator = owner || "admin".equals(myRole);
        java.util.ArrayList<Menus.Item> actions = new java.util.ArrayList<Menus.Item>();
        actions.add(Menus.item("👤", "View profile", new Runnable() {
            public void run() { ProfileDialog.show(a, accountId, name); }
        }));
        if (accountId.length() > 0) {
            actions.add(Menus.item("✉", "Send message", new Runnable() {
                public void run() { openMemberDm(accountId, name); }
            }));
        }
        if (owner && !"owner".equals(role)) {
            actions.add(Menus.item("★", "admin".equals(role) ? "Remove admin" : "Make admin",
                    new Runnable() {
                        public void run() {
                            setMemberRole(memberId, "admin".equals(role) ? "member" : "admin");
                        }
                    }));
        }
        if (moderator && !"owner".equals(role) && !("admin".equals(role) && !owner)) {
            actions.add(Menus.danger("⛔", "Remove from space", new Runnable() {
                public void run() { removeMember(memberId, name); }
            }));
        }
        Menus.show(a, name, role.substring(0, 1).toUpperCase() + role.substring(1),
                actions.toArray(new Menus.Item[0]));
    }

    private void openMemberDm(String accountId, final String name) {
        JSONObject payload = new JSONObject();
        try { payload.put("accountId", accountId); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/dms", payload, null, new Api.Done() {
            public void ok(JSONObject response) {
                int id = response.optInt("conversationId", 0);
                if (id > 0) a.openDm(id, name);
                else if (response.optBoolean("requested", false)) a.toast("Message request sent.");
            }

            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void setMemberRole(int memberId, String role) {
        JSONObject body = new JSONObject();
        try { body.put("role", role); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/members/" + memberId + "/role", body, slug, new Api.Done() {
            public void ok(JSONObject response) { reloadAll(); }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void removeMember(int memberId, String name) {
        new AlertDialog.Builder(a)
                .setTitle("Remove " + name + "?")
                .setMessage("They lose access to this space. An owner or admin can unban them later.")
                .setPositiveButton("Remove", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        JSONObject body = new JSONObject();
                        try { body.put("banned", true); } catch (Exception ignored) { }
                        a.api.exec("POST", "/api/members/" + memberId + "/ban", body, slug,
                                new Api.Done() {
                                    public void ok(JSONObject response) { reloadAll(); }
                                    public void fail(String message, int status) { a.toast(message); }
                                });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void openBannedDialog() {
        a.api.exec("GET", "/api/spaces/" + slug + "/bans", null, null, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped) return;
                JSONArray banned = body.optJSONArray("banned");
                if (banned == null || banned.length() == 0) {
                    a.toast("No banned users in this space.");
                    return;
                }
                final AlertDialog[] dlgRef = new AlertDialog[1];
                LinearLayout panel = Ui.col(a);
                panel.setBackgroundColor(Ui.BG);
                Ui.pad(panel, a, 16, 10, 16, 10);
                ScrollView scroller = new ScrollView(a);
                LinearLayout rows = Ui.col(a);
                scroller.addView(rows);
                for (int i = 0; i < banned.length(); i += 1) {
                    JSONObject u = banned.optJSONObject(i);
                    if (u == null) continue;
                    final int mid = u.optInt("id", 0);
                    final String nm = Ui.cleanName(u.optString("name", ""), "User");
                    LinearLayout r = Ui.row(a);
                    r.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
                    Ui.pad(r, a, 10, 8, 10, 8);
                    LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    rp.bottomMargin = Ui.dp(a, 6);
                    r.setLayoutParams(rp);
                    r.addView(Ui.avatarView(a, a.session, nm, u.optString("avatarUrl", ""), 32));
                    LinearLayout col = Ui.col(a);
                    LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                    cp.leftMargin = Ui.dp(a, 10);
                    col.addView(Ui.bold(a, nm, 14f, Ui.TEXT));
                    String handle = u.optString("username", "");
                    if (handle.length() > 0 && !Ui.badName(handle)) {
                        col.addView(Ui.text(a, "@" + handle, 11.5f, Ui.MUTED));
                    }
                    r.addView(col, cp);
                    TextView unban = Ui.button(a, "Unban", Ui.FIELD, Ui.OK);
                    unban.setContentDescription("Unban " + nm);
                    unban.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View view) {
                            JSONObject payload = new JSONObject();
                            try { payload.put("banned", false); } catch (Exception ignored) { }
                            a.api.exec("POST", "/api/members/" + mid + "/ban", payload, slug, new Api.Done() {
                                public void ok(JSONObject res) {
                                    a.toast(nm + " unbanned.");
                                    if (dlgRef[0] != null) dlgRef[0].dismiss();
                                    reloadAll();
                                }
                                public void fail(String m, int s) { a.toast(m); }
                            });
                        }
                    });
                    r.addView(unban);
                    rows.addView(r);
                }
                panel.addView(scroller, new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 300)));
                dlgRef[0] = new AlertDialog.Builder(a)
                        .setTitle("Banned users")
                        .setView(panel)
                        .setPositiveButton("Close", null)
                        .show();
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void leave() {
        new AlertDialog.Builder(a)
                .setTitle("Leave this space?")
                .setMessage("You can rejoin later with the space ID.")
                .setPositiveButton("Leave", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.api.exec("POST", "/api/spaces/" + slug + "/leave", new JSONObject(), null,
                                new Api.Done() {
                                    public void ok(JSONObject body) {
                                        a.showShell("spaces");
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

    private void deleteSpace() {
        new AlertDialog.Builder(a)
                .setTitle("Delete this space?")
                .setMessage("Every message in it is removed for good. This cannot be undone.")
                .setPositiveButton("Delete", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.api.exec("DELETE", "/api/spaces/" + slug, null, null, new Api.Done() {
                            public void ok(JSONObject body) {
                                a.showShell("spaces");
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

    /* ------------------------------------------- temporary conversations */

    private void loadTempConvs() {
        if (stopped) return;
        a.api.exec("GET", "/api/temp-conversations", null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped) return;
                tempConvs = body.optJSONArray("conversations");
                if (tempConvs == null) tempConvs = new JSONArray();
                tempCooldown = body.optJSONObject("cooldown");
                if (activeTempConv != null) {
                    long activeId = activeTempConv.optLong("id", 0);
                    JSONObject match = null;
                    for (int i = 0; i < tempConvs.length(); i += 1) {
                        JSONObject c = tempConvs.optJSONObject(i);
                        if (c != null && c.optLong("id", 0) == activeId) {
                            match = c;
                            break;
                        }
                    }
                    if (match == null) {
                        handleTempExpired("This Temporary Conversation has expired.");
                        return;
                    }
                    activeTempConv = match;
                }
                if (initialTempConvId > 0 && activeTempConv == null) {
                    for (int i = 0; i < tempConvs.length(); i += 1) {
                        JSONObject c = tempConvs.optJSONObject(i);
                        if (c != null && c.optLong("id", 0) == initialTempConvId) {
                            enterTempConv(c);
                            if (initialJumpMsgId > 0) {
                                long jmp = initialJumpMsgId;
                                initialJumpMsgId = 0L;
                                jumpToTempMessage(initialTempConvId, jmp);
                            }
                            return;
                        }
                    }
                }
                renderTempBar();
            }

            public void fail(String message, int status) { }
        });
    }

    private String formatShortRemaining(long ms) {
        if (ms <= 0) return "Expired";
        long mins = (ms + 59999L) / 60000L;
        long hrs = mins / 60L;
        long remM = mins % 60L;
        if (hrs >= 24) {
            return (hrs / 24L) + "d " + (hrs % 24L) + "h";
        }
        if (hrs > 0) return hrs + "h " + remM + "m";
        return mins + "m";
    }

    private void renderTempBar() {
        if (stopped || tempBar == null || tempBarScroll == null) return;
        tempBar.removeAllViews();
        int count = tempConvs == null ? 0 : tempConvs.length();
        if (tempBtn != null) {
            tempBtn.setText(count > 0 ? "Temp (" + count + ")" : "Temp");
            tempBtn.setContentDescription(count > 0
                    ? "Temporary conversations, " + count + " active"
                    : "Temporary conversations");
        }
        if (count == 0) {
            tempBarScroll.setVisibility(View.GONE);
        } else {
            tempBarScroll.setVisibility(View.VISIBLE);
            TextView label = Ui.bold(a, "TEMP: ", 11f, Ui.OK);
            label.setGravity(Gravity.CENTER_VERTICAL);
            tempBar.addView(label);
            long now = System.currentTimeMillis();
            for (int i = 0; i < count; i += 1) {
                final JSONObject conv = tempConvs.optJSONObject(i);
                if (conv == null) continue;
                boolean isActive = activeTempConv != null
                        && activeTempConv.optLong("id", 0) == conv.optLong("id", 0);
                String convName = conv.optString("name", "Temp");
                String remaining = formatShortRemaining(conv.optLong("expiresAt", 0) - now);
                String chipText = convName + " · " + remaining;
                TextView chip = Ui.button(a, chipText,
                        isActive ? 0x334FE3C1 : 0x268B7CFF,
                        isActive ? Ui.OK : Ui.TEXT);
                chip.setTextSize(12f);
                chip.setSelected(isActive);
                chip.setContentDescription((isActive ? "Exit " : "Open ") + "temporary room " + convName + ", " + remaining + " left");
                Ui.pad(chip, a, 10, 5, 10, 5);
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.rightMargin = Ui.dp(a, 6);
                chip.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (activeTempConv != null
                                && activeTempConv.optLong("id", 0) == conv.optLong("id", 0)) {
                            exitTempConv();
                        } else {
                            enterTempConv(conv);
                        }
                    }
                });
                tempBar.addView(chip, lp);
            }
        }
        updateTempBanner();
    }

    private void updateTempBanner() {
        if (tempBanner == null) return;
        if (activeTempConv == null) {
            tempBanner.setVisibility(View.GONE);
            if (pollBtn != null) pollBtn.setVisibility(View.VISIBLE);
            if (attachBtn != null) attachBtn.setVisibility(View.VISIBLE);
            if (gifBtn != null) gifBtn.setVisibility(View.VISIBLE);
            if (composer != null) composer.setHint("Message #" + spaceName);
            renderAttachStrip();
            renderPinnedBar();
            return;
        }
        tempBanner.setVisibility(View.VISIBLE);
        if (pollBtn != null) pollBtn.setVisibility(View.GONE);
        if (attachBtn != null) attachBtn.setVisibility(View.GONE);
        // GIFs are provider URLs, not uploads, so they also work in a
        // temporary room.
        if (gifBtn != null) gifBtn.setVisibility(View.VISIBLE);
        if (composer != null) composer.setHint("Message temporary room…");
        renderAttachStrip();
        renderPinnedBar();
        tempBannerTitle.setText("⏳ " + activeTempConv.optString("name", "Temporary Conversation"));
        long rem = activeTempConv.optLong("expiresAt", 0) - System.currentTimeMillis();
        String desc = activeTempConv.optString("description", "");
        String meta = "by " + activeTempConv.optString("creatorName", "Member")
                + " · " + formatShortRemaining(rem) + " left";
        if (desc.length() > 0) meta += "\n" + desc;
        tempBannerMeta.setText(meta);
        boolean canClose = activeTempConv.optString("creatorAccountId", "").equals(a.session.userId)
                || "owner".equals(myRole) || "admin".equals(myRole);
        tempBannerClose.setVisibility(canClose ? View.VISIBLE : View.GONE);
    }

    private void openTempConvDialog() {
        a.api.exec("GET", "/api/temp-conversations", null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped) return;
                tempConvs = body.optJSONArray("conversations");
                if (tempConvs == null) tempConvs = new JSONArray();
                tempCooldown = body.optJSONObject("cooldown");
                if (initialTempConvId > 0 && activeTempConv == null) {
                    for (int i = 0; i < tempConvs.length(); i += 1) {
                        JSONObject c = tempConvs.optJSONObject(i);
                        if (c != null && c.optLong("id", 0) == initialTempConvId) {
                            enterTempConv(c);
                            if (initialJumpMsgId > 0) {
                                long jmp = initialJumpMsgId;
                                initialJumpMsgId = 0L;
                                jumpToTempMessage(initialTempConvId, jmp);
                            }
                            return;
                        }
                    }
                }
                renderTempBar();
                showTempConvCreateDialog();
            }

            public void fail(String message, int status) {
                showTempConvCreateDialog();
            }
        });
    }

    private void showTempConvCreateDialog() {
        final AlertDialog[] dlgRef = new AlertDialog[1];
        LinearLayout panel = Ui.col(a);
        panel.setBackgroundColor(Ui.BG);
        Ui.pad(panel, a, 16, 10, 16, 8);

        if (tempConvs != null && tempConvs.length() > 0) {
            panel.addView(Ui.bold(a, "ACTIVE IN THIS SPACE", 11f, Ui.MUTED));
            long now = System.currentTimeMillis();
            for (int i = 0; i < tempConvs.length(); i += 1) {
                final JSONObject c = tempConvs.optJSONObject(i);
                if (c == null) continue;
                final long cid = c.optLong("id", 0);
                boolean isCurrent = activeTempConv != null && activeTempConv.optLong("id", 0) == cid;
                LinearLayout row = Ui.row(a);
                row.setBackground(Ui.round(isCurrent ? Ui.CHIP_BG : Ui.PANEL, Ui.dp(a, 12)));
                Ui.pad(row, a, 10, 8, 10, 8);
                LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rp.topMargin = Ui.dp(a, 6);
                row.setLayoutParams(rp);

                LinearLayout info = Ui.col(a);
                info.addView(Ui.bold(a, c.optString("name", "Temp"), 13.5f, Ui.TEXT));
                String meta = "by " + c.optString("creatorName", "Member")
                        + " · " + formatShortRemaining(c.optLong("expiresAt", 0) - now) + " left";
                String desc = c.optString("description", "");
                if (desc.length() > 0) meta += "\n" + desc;
                info.addView(Ui.text(a, meta, 11.5f, Ui.MUTED));
                row.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                TextView openBtn = Ui.button(a, isCurrent ? "Exit" : "Open", Ui.FIELD, Ui.ACCENT);
                openBtn.setTextSize(12f);
                Ui.pad(openBtn, a, 10, 6, 10, 6);
                openBtn.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        if (dlgRef[0] != null) dlgRef[0].dismiss();
                        if (isCurrent) exitTempConv();
                        else enterTempConv(c);
                    }
                });
                row.addView(openBtn);
                panel.addView(row);
            }
            TextView newHdr = Ui.bold(a, "CREATE NEW (48H LIFETIME)", 11f, Ui.MUTED);
            newHdr.setPadding(0, Ui.dp(a, 14), 0, Ui.dp(a, 6));
            panel.addView(newHdr);
        }

        boolean canCreate = tempCooldown == null || tempCooldown.optBoolean("canCreate", true);
        String cdText;
        if (canCreate) {
            cdText = "Available now. Expires automatically in 48 hours.\n1 Temporary Conversation every 7 days per account across all spaces.";
        } else {
            String msg = tempCooldown.optString("message",
                    "You can create another Temporary Conversation in 7 days, 0 hours.");
            long nextAt = tempCooldown.optLong("nextEligibleAt", 0);
            String dateStr = nextAt > 0
                    ? java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT)
                            .format(new java.util.Date(nextAt))
                    : "";
            cdText = msg + (dateStr.length() > 0 ? "\nNext eligible: " + dateStr : "");
        }
        TextView cdBox = Ui.text(a, cdText, 12.5f, canCreate ? Ui.OK : Ui.DANGER);
        cdBox.setBackground(Ui.round(canCreate ? 0x224FE3C1 : 0x22FF7C92, Ui.dp(a, 10)));
        Ui.pad(cdBox, a, 10, 8, 10, 8);
        panel.addView(cdBox);

        final EditText nameInput = Ui.input(a, "Conversation name");
        nameInput.setSingleLine(true);
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        np.topMargin = Ui.dp(a, 10);
        panel.addView(nameInput, np);

        final EditText descInput = Ui.input(a, "Description (optional)");
        descInput.setMaxLines(3);
        LinearLayout.LayoutParams dp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dp.topMargin = Ui.dp(a, 8);
        panel.addView(descInput, dp);

        ScrollView scroller = new ScrollView(a);
        scroller.addView(panel);
        AlertDialog.Builder builder = new AlertDialog.Builder(a)
                .setTitle("Temporary Conversations")
                .setView(scroller)
                .setNegativeButton("Cancel", null);
        if (canCreate) {
            builder.setPositiveButton("Create", new DialogInterface.OnClickListener() {
                public void onClick(DialogInterface dialog, int which) {
                    String name = nameInput.getText().toString().trim();
                    String desc = descInput.getText().toString().trim();
                    if (name.length() < 2) {
                        a.toast("Give the conversation a name (2+ characters).");
                        return;
                    }
                    JSONObject payload = new JSONObject();
                    try {
                        payload.put("name", name);
                        payload.put("description", desc);
                    } catch (Exception ignored) { }
                    a.api.exec("POST", "/api/temp-conversations", payload, slug, new Api.Done() {
                        public void ok(JSONObject res) {
                            tempCooldown = res.optJSONObject("cooldown");
                            JSONObject conv = res.optJSONObject("conversation");
                            loadTempConvs();
                            if (conv != null) enterTempConv(conv);
                            a.toast("Temporary Conversation created (expires in 48h).");
                        }

                        public void fail(String message, int status) {
                            a.toast(message);
                            loadTempConvs();
                        }
                    });
                }
            });
        }
        dlgRef[0] = builder.create();
        dlgRef[0].show();
    }

    private void enterTempConv(JSONObject conv) {
        if (stopped || conv == null) return;
        saveComposerDraft();
        activeTempConv = conv;
        restoreCurrentDraft();
        anchored = false;
        if (jumpLatestBar != null) jumpLatestBar.setVisibility(View.GONE);
        renderPulseBar();
        if (typingHelper != null) typingHelper.setTarget("temp", String.valueOf(conv.optLong("id", 0)), slug);
        clearReply();
        reloadingHistory = false;
        recentReactionFloorId = 0;
        lastId = 0;
        since = 0;
        lastReactSig = "";
        lastPollSig = "";
        pager.emptyText("Temporary room open. Messages auto-delete in 48 hours.");
        pager.reset();
        renderTempBar();
        load();
        startStreamAndPoll();
        startTempTimer();
    }

    private void exitTempConv() {
        if (tempTick != null) a.handler().removeCallbacks(tempTick);
        saveComposerDraft();
        activeTempConv = null;
        restoreCurrentDraft();
        anchored = false;
        if (jumpLatestBar != null) jumpLatestBar.setVisibility(View.GONE);
        renderPulseBar();
        if (typingHelper != null) typingHelper.setTarget("space", slug, slug);
        clearReply();
        reloadingHistory = false;
        recentReactionFloorId = 0;
        lastId = 0;
        since = 0;
        lastReactSig = "";
        lastPollSig = "";
        pager.emptyText("No messages yet. Say hello.");
        pager.reset();
        renderTempBar();
        load();
        startStreamAndPoll();
    }

    private void startTempTimer() {
        if (tempTick != null) a.handler().removeCallbacks(tempTick);
        tempTick = new Runnable() {
            public void run() {
                if (stopped || activeTempConv == null) return;
                if (System.currentTimeMillis() >= activeTempConv.optLong("expiresAt", 0)) {
                    handleTempExpired("This Temporary Conversation has expired.");
                    return;
                }
                if (initialTempConvId > 0 && activeTempConv == null) {
                    for (int i = 0; i < tempConvs.length(); i += 1) {
                        JSONObject c = tempConvs.optJSONObject(i);
                        if (c != null && c.optLong("id", 0) == initialTempConvId) {
                            enterTempConv(c);
                            if (initialJumpMsgId > 0) {
                                long jmp = initialJumpMsgId;
                                initialJumpMsgId = 0L;
                                jumpToTempMessage(initialTempConvId, jmp);
                            }
                            return;
                        }
                    }
                }
                renderTempBar();
                a.handler().postDelayed(this, 10000);
            }
        };
        a.handler().postDelayed(tempTick, 10000);
    }

    private void applyTempFeed(JSONObject body) {
        if (stopped || body == null || activeTempConv == null) return;
        JSONObject conv = body.optJSONObject("conversation");
        if (conv != null) activeTempConv = conv;
        boolean needsRebuild = false;
        boolean addedNew = false;

        JSONArray msgs = body.optJSONArray("messages");
        long newestLoaded = pager.newestId();
        boolean merging = reloadingHistory;
        reloadingHistory = false;
        boolean history = body.has("hasMore");
        boolean first = !merging && (history || (pager.isEmpty() && lastId == 0));
        if (msgs != null) {
            if (first && msgs.length() > 0) {
                long minRecent = msgs.optJSONObject(0) == null ? 0 : msgs.optJSONObject(0).optLong("id", 0);
                if (minRecent > 0) recentReactionFloorId = minRecent;
            }
            for (int i = 0; i < msgs.length(); i += 1) {
                JSONObject m = msgs.optJSONObject(i);
                if (m == null) continue;
                long id = m.optLong("id", 0);
                if (!merging && !first && id <= newestLoaded) continue;
                lastId = Math.max(lastId, id);
                String cid = m.optString("clientId", "");
                if (cid.length() > 0) pager.removePending(cid);
                addedNew = true;
            }
            if (merging) pager.mergeLatest(msgs, body.optBoolean("hasMore", false));
            else if (first) pager.setMessages(msgs, body.optBoolean("hasMore", false));
            else if (addedNew) pager.append(msgs);
        }
        JSONArray edited = body.optJSONArray("edited");
        if (edited != null && edited.length() > 0) {
            for (int i = 0; i < edited.length(); i += 1) {
                JSONObject e = edited.optJSONObject(i);
                if (e == null) continue;
                long eid = e.optLong("id", 0);
                for (JSONObject existing : pager.messages()) {
                    if (existing.optLong("id", 0) != eid) continue;
                    String nb = e.optString("body", "");
                    long ne = e.optLong("edited_at", 0);
                    if (!nb.equals(existing.optString("body", ""))
                            || ne != existing.optLong("edited_at", 0)) {
                        try {
                            existing.put("body", nb);
                            existing.put("edited_at", ne);
                        } catch (Exception ignored) { }
                        needsRebuild = true;
                    }
                }
            }
        }
        JSONArray deleted = body.optJSONArray("deleted");
        if (deleted != null && deleted.length() > 0) {
            for (int i = 0; i < deleted.length(); i += 1) {
                JSONObject d = deleted.optJSONObject(i);
                if (d == null) continue;
                long did = d.optLong("id", 0);
                for (int j = pager.messages().size() - 1; j >= 0; j -= 1) {
                    if (pager.messages().get(j).optLong("id", 0) == did) {
                        pager.messages().remove(j);
                        needsRebuild = true;
                    }
                }
            }
        }
        JSONObject reactions = body.optJSONObject("reactions");
        if (reactions != null) {
            String sig = reactions.toString();
            if (!sig.equals(lastReactSig) || merging) {
                lastReactSig = sig;
                java.util.Set<Long> updatedRecent = new java.util.HashSet<Long>();
                java.util.Iterator<String> keys = reactions.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    try {
                        long mid = Long.parseLong(k);
                        updatedRecent.add(mid);
                        reactionsMap.put(mid, reactions.optJSONArray(k));
                    } catch (Exception ignored) { }
                }
                for (JSONObject m : pager.messages()) {
                    long mid = m.optLong("id", 0);
                    if (updatedRecent.contains(mid)) {
                        try { m.put("reactions", reactionsMap.get(mid)); } catch (Exception ignored) { }
                    } else if (recentReactionFloorId == 0 || mid >= recentReactionFloorId) {
                        reactionsMap.remove(mid);
                        try { m.put("reactions", new JSONArray()); } catch (Exception ignored) { }
                    }
                }
                needsRebuild = true;
            }
        }
        long nextSince = body.optLong("now", 0);
        if (nextSince > 0) since = nextSince;
        updateTempBanner();
        if (needsRebuild) pager.repaint(false);
    }

    private void handleTempExpired(String message) {
        if (activeTempConv == null) return;
        a.toast(message == null || message.length() == 0
                ? "This Temporary Conversation has expired." : message);
        exitTempConv();
        loadTempConvs();
    }

    private void deleteActiveTempConv() {
        if (activeTempConv == null) return;
        final long convId = activeTempConv.optLong("id", 0);
        new AlertDialog.Builder(a)
                .setTitle("Close Temporary Conversation?")
                .setMessage("Its messages will be permanently deleted. Your 7-day creation cooldown will NOT reset.")
                .setPositiveButton("Close room", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        a.api.exec("DELETE", "/api/temp-conversations/" + convId, null, slug, new Api.Done() {
                            public void ok(JSONObject body) {
                                a.toast("Temporary Conversation closed.");
                                exitTempConv();
                                loadTempConvs();
                            }

                            public void fail(String message, int status) { a.toast(message); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /* ----------------------------------------------------------- space polls */

    private View pollCardView(final JSONObject message, final JSONObject pollObj) {
        final long pollId = pollObj.optLong("id", 0);
        long expiresAt = pollObj.optLong("expiresAt", 0);
        boolean expired = expiresAt > 0 && expiresAt <= System.currentTimeMillis();
        final boolean closed = pollObj.optBoolean("closed", false)
                || pollObj.optLong("closedAt", 0) > 0 || expired;
        boolean multi = pollObj.optBoolean("multipleChoice", false);
        int totalVotes = pollObj.optInt("totalVotes", 0);

        LinearLayout card = Ui.col(a);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 12)));
        Ui.pad(card, a, 12, 10, 12, 10);
        int widthDp = Math.min(280, Math.max(210, Math.round(
                a.getResources().getDisplayMetrics().widthPixels
                        / a.getResources().getDisplayMetrics().density * 0.70f)));
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(
                Ui.dp(a, widthDp), ViewGroup.LayoutParams.WRAP_CONTENT);
        card.setLayoutParams(cardParams);

        LinearLayout head = Ui.row(a);
        TextView q = Ui.bold(a, pollObj.optString("question", "Poll"), 14.5f, Ui.TEXT);
        head.addView(q, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        String statusText = closed ? (expired && pollObj.optLong("closedAt", 0) == 0 ? "EXPIRED" : "CLOSED") : "OPEN";
        TextView badge = Ui.bold(a, statusText, 10f, closed ? Ui.DANGER : Ui.OK);
        badge.setBackground(Ui.round(closed ? 0x26FF7C92 : 0x264FE3C1, Ui.dp(a, 8)));
        Ui.pad(badge, a, 7, 2, 7, 2);
        head.addView(badge);
        card.addView(head);

        JSONArray options = pollObj.optJSONArray("options");
        for (int i = 0; options != null && i < options.length(); i += 1) {
            final JSONObject opt = options.optJSONObject(i);
            if (opt == null) continue;
            final long optId = opt.optLong("id", 0);
            int votes = opt.optInt("votes", 0);
            boolean voted = opt.optBoolean("voted", false);
            int pct = totalVotes > 0 ? Math.round((votes * 100f) / totalVotes) : 0;

            FrameLayout optBox = new FrameLayout(a);
            optBox.setBackground(Ui.round(voted ? Ui.CHIP_BG : Ui.FIELD, Ui.dp(a, 9)));
            LinearLayout.LayoutParams op = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            op.topMargin = Ui.dp(a, 7);

            LinearLayout barTrack = Ui.row(a);
            barTrack.setWeightSum(100f);
            barTrack.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            if (pct > 0) {
                View barFill = new View(a);
                barFill.setBackground(Ui.round(voted ? 0x558B7CFF : 0x308B7CFF, Ui.dp(a, 9)));
                barTrack.addView(barFill, new LinearLayout.LayoutParams(
                        0, ViewGroup.LayoutParams.MATCH_PARENT, Math.max(4f, (float) pct)));
            }
            if (pct < 100) {
                View spacer = new View(a);
                barTrack.addView(spacer, new LinearLayout.LayoutParams(
                        0, ViewGroup.LayoutParams.MATCH_PARENT, 100f - (pct > 0 ? Math.max(4f, (float) pct) : 0f)));
            }
            optBox.addView(barTrack, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            optBox.setMinimumHeight(Ui.dp(a, 48));
            optBox.setSelected(voted);
            String optLabel = opt.optString("label", "");
            optBox.setContentDescription(optLabel + ", " + votes + (votes == 1 ? " vote" : " votes")
                    + ", " + pct + " percent"
                    + (voted ? ", selected" : "")
                    + (closed ? ", poll closed" : ""));

            LinearLayout optRow = Ui.row(a);
            optRow.setGravity(Gravity.CENTER_VERTICAL);
            Ui.pad(optRow, a, 10, 10, 10, 10);
            TextView lbl = Ui.text(a, (voted ? "✓ " : "") + optLabel, 13f, Ui.TEXT);
            optRow.addView(lbl, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            TextView stats = Ui.text(a, votes + " (" + pct + "%)", 11.5f, Ui.MUTED);
            optRow.addView(stats);
            optBox.addView(optRow, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL));

            if (!closed) {
                optBox.setClickable(true);
                optBox.setFocusable(true);
                optBox.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        votePollOption(message, pollId, optId);
                    }
                });
            }
            card.addView(optBox, op);
        }

        LinearLayout foot = Ui.row(a);
        foot.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams fp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        fp.topMargin = Ui.dp(a, 8);
        String summary = totalVotes + (totalVotes == 1 ? " vote" : " votes")
                + " · " + (multi ? "Multiple choice" : "Single choice");
        if (!closed && expiresAt > 0) {
            summary += " · Ends in " + formatShortRemaining(expiresAt - System.currentTimeMillis());
        }
        TextView footTxt = Ui.text(a, summary, 11f, Ui.MUTED);
        foot.addView(footTxt, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        boolean canClose = !closed && (pollObj.optString("creatorAccountId", "").equals(a.session.userId)
                || "owner".equals(myRole) || "admin".equals(myRole));
        if (canClose) {
            TextView closeBtn = Ui.bold(a, "Close", 11.5f, Ui.ACCENT);
            Ui.minTouchTarget(closeBtn, a);
            closeBtn.setGravity(Gravity.CENTER);
            closeBtn.setPadding(Ui.dp(a, 10), Ui.dp(a, 6), Ui.dp(a, 4), Ui.dp(a, 6));
            closeBtn.setContentDescription("Close poll");
            closeBtn.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    a.api.exec("POST", "/api/polls/" + pollId + "/close", new JSONObject(), slug, new Api.Done() {
                        public void ok(JSONObject res) {
                            JSONObject upd = res.optJSONObject("poll");
                            if (upd != null) {
                                try { message.put("poll", upd); } catch (Exception ignored) { }
                                pager.repaint(false);
                            }
                            a.toast("Poll closed.");
                        }

                        public void fail(String msg, int status) { a.toast(msg); }
                    });
                }
            });
            foot.addView(closeBtn);
        }
        card.addView(foot, fp);
        return card;
    }

    private void votePollOption(final JSONObject message, long pollId, long optionId) {
        JSONObject payload = new JSONObject();
        try { payload.put("toggleOptionId", optionId); } catch (Exception ignored) { }
        a.api.exec("POST", "/api/polls/" + pollId + "/vote", payload, slug, new Api.Done() {
            public void ok(JSONObject res) {
                JSONObject upd = res.optJSONObject("poll");
                if (upd != null) {
                    try { message.put("poll", upd); } catch (Exception ignored) { }
                    pager.repaint(false);
                }
            }

            public void fail(String msg, int status) {
                a.toast(msg);
                reloadAll();
            }
        });
    }

    private void openPollDialog() {
        if (activeTempConv != null) {
            a.toast("Polls can only be created in the main space.");
            return;
        }
        LinearLayout panel = Ui.col(a);
        panel.setBackgroundColor(Ui.BG);
        Ui.pad(panel, a, 16, 10, 16, 8);

        final EditText questionInput = Ui.input(a, "Ask a question…");
        questionInput.setSingleLine(true);
        panel.addView(questionInput);

        final LinearLayout optionsHost = Ui.col(a);
        LinearLayout.LayoutParams ohp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ohp.topMargin = Ui.dp(a, 10);
        panel.addView(optionsHost, ohp);

        final java.util.List<EditText> optionInputs = new java.util.ArrayList<EditText>();
        final Runnable addOptionRow = new Runnable() {
            public void run() {
                if (optionInputs.size() >= 10) return;
                final EditText opt = Ui.input(a, "Option " + (optionInputs.size() + 1));
                opt.setSingleLine(true);
                LinearLayout.LayoutParams op = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                op.topMargin = Ui.dp(a, 6);
                optionInputs.add(opt);
                optionsHost.addView(opt, op);
            }
        };
        addOptionRow.run();
        addOptionRow.run();

        TextView addOptBtn = Ui.bold(a, "+ Add option", 13f, Ui.ACCENT);
        addOptBtn.setPadding(0, Ui.dp(a, 8), 0, Ui.dp(a, 8));
        addOptBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { addOptionRow.run(); }
        });
        panel.addView(addOptBtn);

        final android.widget.CheckBox multiBox = new android.widget.CheckBox(a);
        multiBox.setText("Allow multiple choices");
        multiBox.setTextColor(Ui.TEXT);
        panel.addView(multiBox);

        final android.widget.Spinner expSpinner = new android.widget.Spinner(a);
        final String[] expLabels = {"No expiration", "1 hour", "6 hours", "24 hours", "48 hours", "7 days"};
        final int[] expMins = {0, 60, 360, 1440, 2880, 10080};
        android.widget.ArrayAdapter<String> adapter = new android.widget.ArrayAdapter<String>(
                a, android.R.layout.simple_spinner_dropdown_item, expLabels);
        expSpinner.setAdapter(adapter);
        panel.addView(expSpinner);

        ScrollView scroller = new ScrollView(a);
        scroller.addView(panel);

        new AlertDialog.Builder(a)
                .setTitle("Create Poll")
                .setView(scroller)
                .setPositiveButton("Create Poll", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        String q = questionInput.getText().toString().trim();
                        JSONArray opts = new JSONArray();
                        for (EditText et : optionInputs) {
                            String v = et.getText().toString().trim();
                            if (v.length() > 0) opts.put(v);
                        }
                        if (q.length() < 2) {
                            a.toast("Enter a poll question (2+ characters).");
                            return;
                        }
                        if (opts.length() < 2) {
                            a.toast("Provide at least 2 options.");
                            return;
                        }
                        int sel = expSpinner.getSelectedItemPosition();
                        int mins = sel >= 0 && sel < expMins.length ? expMins[sel] : 0;
                        JSONObject payload = new JSONObject();
                        try {
                            payload.put("question", q);
                            payload.put("options", opts);
                            payload.put("multipleChoice", multiBox.isChecked());
                            if (mins > 0) payload.put("expiresInMinutes", mins);
                            payload.put("clientId", java.util.UUID.randomUUID().toString());
                        } catch (Exception ignored) { }
                        a.api.exec("POST", "/api/polls", payload, slug, new Api.Done() {
                            public void ok(JSONObject res) { load(); }
                            public void fail(String msg, int status) { a.toast(msg); }
                        });
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void openSearch() {
        if (activeTempConv != null) {
            final long convId = activeTempConv.optLong("id", 0);
            SearchDialog.show(a, "temp", slug, String.valueOf(convId),
                    "Temp: " + activeTempConv.optString("name", "Room"),
                    new SearchDialog.OnJump() {
                        public void jump(long messageId) { jumpToTempMessage(convId, messageId); }
                    });
        } else {
            SearchDialog.show(a, "space", slug, slug, spaceName, new SearchDialog.OnJump() {
                public void jump(long messageId) { jumpToSpaceMessage(messageId); }
            });
        }
    }

    private void jumpToSpaceMessage(final long targetId) {
        if (stopped || targetId <= 0) return;
        a.api.exec("GET", "/api/feed?around=" + targetId, null, slug, new Api.Done() {
            public void ok(JSONObject body) {
                if (stopped || activeTempConv != null) return;
                JSONArray msgs = body.optJSONArray("messages");
                if (msgs != null) {
                    anchored = body.optBoolean("hasNewer", false);
                    if (jumpLatestBar != null) {
                        jumpLatestBar.setVisibility(anchored ? View.VISIBLE : View.GONE);
                    }
                    pager.setMessages(msgs, body.optBoolean("hasMore", false));
                    applyFeedMetaOnly(body);
                    pager.scrollToMessageId(targetId);
                    JSONObject readBody = new JSONObject();
                    try { readBody.put("lastId", pager.newestId()); } catch (Exception ignored) { }
                    a.api.exec("POST", "/api/spaces/" + slug + "/read", readBody, null, null);
                }
            }
            public void fail(String message, int status) { a.toast(message); }
        });
    }

    private void jumpToTempMessage(final long convId, final long targetId) {
        if (stopped || convId <= 0 || targetId <= 0) return;
        a.api.exec("GET", "/api/temp-conversations/" + convId + "/messages?around=" + targetId,
                null, slug, new Api.Done() {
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
                        }
                    }
                    public void fail(String message, int status) { a.toast(message); }
                });
    }

    private void applyFeedMetaOnly(JSONObject body) {
        if (body.has("pinned")) {
            JSONArray nextPinned = body.optJSONArray("pinned");
            pinnedMessages = nextPinned == null ? new JSONArray() : nextPinned;
            renderPinnedBar();
        }
        if (body.has("pulses")) {
            JSONArray nextPulses = body.optJSONArray("pulses");
            pulses = nextPulses == null ? new JSONArray() : nextPulses;
            renderPulseBar();
        }
    }

    private void reloadLatestFromJump() {
        anchored = false;
        if (jumpLatestBar != null) jumpLatestBar.setVisibility(View.GONE);
        lastId = 0;
        since = 0;
        pager.reset();
        load();
    }

    private void openPulseDialog() {
        PulseDialog.show(a, slug, pulses, myRole, new PulseDialog.Updated() {
            public void onPulses(JSONArray next) {
                pulses = next;
                renderPulseBar();
            }
        });
    }

    private void renderPulseBar() {
        if (pulseBtn != null) {
            long now = System.currentTimeMillis();
            int active = 0;
            for (int i = 0; i < pulses.length(); i += 1) {
                JSONObject p = pulses.optJSONObject(i);
                if (p != null && p.optLong("expiresAt", 0) > now) active += 1;
            }
            pulseBtn.setText(active > 0 ? "⚡ " + active : "⚡");
        }
        if (pulseBarScroll == null || pulseBar == null) return;
        pulseBar.removeAllViews();
        if (activeTempConv != null) {
            pulseBarScroll.setVisibility(View.GONE);
            return;
        }
        long now = System.currentTimeMillis();
        int shown = 0;
        for (int i = 0; i < pulses.length(); i += 1) {
            JSONObject p = pulses.optJSONObject(i);
            if (p == null || p.optLong("expiresAt", 0) <= now) continue;
            shown += 1;
            String label = p.optString("emoji", "⚡") + " "
                    + Ui.cleanName(p.optString("creatorName", ""), "Member")
                    + " · " + PulseDialog.categoryLabel(p.optString("category", "custom"));
            JSONArray joins = p.optJSONArray("joins");
            if (joins != null && joins.length() > 0) label += " (+" + joins.length() + ")";
            TextView chip = Ui.button(a, label, Ui.FIELD, Ui.TEXT);
            chip.setTextSize(11.5f);
            Ui.pad(chip, a, 10, 5, 10, 5);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(a, 6);
            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) { openPulseDialog(); }
            });
            pulseBar.addView(chip, cp);
        }
        pulseBarScroll.setVisibility(shown > 0 ? View.VISIBLE : View.GONE);
    }

    private String currentDraftKey() {
        if (activeTempConv != null) {
            return "temp:" + activeTempConv.optLong("id", 0);
        }
        return "space:" + slug;
    }

    private void saveComposerDraft() {
        if (composer == null || lastDraftKey.length() == 0) return;
        Session.saveDraft(a, lastDraftKey, composer.getText().toString());
    }

    private void restoreCurrentDraft() {
        String key = currentDraftKey();
        lastDraftKey = key;
        if (composer == null) return;
        String saved = Session.loadDraft(a, key);
        composer.setText(saved);
        if (saved.length() > 0) composer.setSelection(saved.length());
        if (clearDraftBtn != null) {
            clearDraftBtn.setVisibility(saved.trim().length() > 0 ? View.VISIBLE : View.GONE);
        }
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
        saveComposerDraft();
        if (typingHelper != null) typingHelper.stop();
        if (live != null) live.stop();
        live = null;
        if (poll != null) a.handler().removeCallbacks(poll);
        if (tempTick != null) a.handler().removeCallbacks(tempTick);
        if (pager != null) pager.stop();
    }

    private void uploadAndSendVoice(final byte[] bytes, final String fileName, final String mime, final long durationMs) {
        a.toast("Uploading voice message…");
        a.api.upload("/api/files?space=" + slug, bytes, mime, fileName, new Api.Done() {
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
                    a.api.exec("POST", "/api/messages", msgBody, slug, new Api.Done() {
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
