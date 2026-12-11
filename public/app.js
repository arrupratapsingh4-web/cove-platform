/**
 * Cove — small private spaces.
 *
 * Identity is a Supabase account (email + password). Supabase gives every
 * account a UUID and hands the browser a JWT; the Worker verifies that token
 * and uses its `sub` as the only identity. Nothing about the device, the
 * network or an IP address identifies anyone.
 *
 * Stored on this device:
 *   - the Supabase session (access + refresh token), so the login survives a
 *     reload, an app restart and a phone reboot;
 *   - the last space that was open, to land back in it.
 */

import { createGifPicker } from "./gif-picker.js";

const AUTH_KEY = "cove.auth.v1";
const LAST_SPACE_KEY = "cove.lastSpace.v3";
const LAST_LOCATION_KEY = "cove.lastLocation.v1";
const DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
// A browser tab and an installed PWA keep separate preference rows on the
// server. Native clients can send their own platform header.
const PLATFORM =
  window.matchMedia && window.matchMedia("(display-mode: standalone)").matches ? "pwa" : "web";

/* Presence is heartbeat-based. A device row is refreshed every 50s and expires
 * after 120s, so a closed tab, a lost connection or a crashed app goes offline
 * on its own instead of depending on a logout click. */
const PRESENCE_TTL_MS = 120000;
const DEVICE_KEY = "cove.device.v1";

function coveDeviceId() {
  let id = readStore(DEVICE_KEY);
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id || "")) {
    const raw = (crypto.randomUUID?.() || `${Date.now()}${Math.random().toString(36).slice(2)}`).replace(/-/g, "");
    id = raw.slice(0, 48);
    writeStore(DEVICE_KEY, id);
  }
  return id;
}

function accountOnline(account) {
  if (!account || account.status !== "online") return false;
  const seen = Number(account.lastSeenAt || 0);
  return !seen || Date.now() - seen < PRESENCE_TTL_MS;
}

function statusLine(account) {
  if (accountOnline(account)) return "● Online";
  const seen = Number(account?.lastSeenAt || 0);
  if (!seen) return "○ Offline";
  const minutes = Math.floor((Date.now() - seen) / 60000);
  if (minutes < 1) return "○ Last seen just now";
  if (minutes < 60) return `○ Last seen ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `○ Last seen ${hours}h ago`;
  return `○ Last seen ${Math.floor(hours / 24)}d ago`;
}

const EMOJIS = [
  "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣", "🙂", "🙃", "😉", "😊",
  "😇", "🥰", "😍", "🤩", "😘", "😗", "😚", "😙", "😋", "😛", "😜", "🤪",
  "😝", "🤑", "🤗", "🤭", "🤔", "🤐", "😐", "😑", "😶", "😏", "😒", "🙄",
  "😬", "😌", "😔", "😪", "🤤", "😴", "😷", "🤒", "🤕", "🤢", "🤮", "🥵",
  "🥶", "😵", "🤯", "🤠", "🥳", "😎", "🤓", "🧐", "😕", "😟", "🙁", "😮",
  "😯", "😲", "😳", "🥺", "😢", "😭", "😱", "😖", "😣", "😞", "😓", "😩",
  "😫", "🥱", "😤", "😡", "😠", "🤬", "😈", "👻", "💀", "👍", "👎", "👏",
  "🙌", "🙏", "💪", "🔥", "✨", "💯", "🎉", "❤️", "🧡", "💚", "💙", "💜",
  "🖤", "💔", "⭐", "✅", "❌",
];

const state = {
  user: null,
  space: null,
  slug: "",
  device: null,
  members: [],
  messages: [],
  lastId: 0,
  since: 0,
  pending: [],
  editingId: null,
  replyTo: null,
  pinned: [],
  pollTimer: null,
  streamController: null,
  streamRetryTimer: null,
  pendingMessages: [],
  spaces: [],
  spacesLoaded: false,
  renameSlug: null,
  renameTarget: null,
  authMode: "login",
  authNext: "",
  profile: null,
  addingAccount: false,
  addReturnId: "",
  addReturnSession: null,
  iconTarget: null,
  iconTargetName: "",
  iconPreview: null,
  spacePrefs: new Map(),
  friendPrefs: new Map(),
  notifTarget: null,
  spaceLoadedOnce: false,
  notifiedSpace: new Set(),
  notifiedFriend: new Set(),
  friendNotifyWatermark: new Map(),
  friendNotifySeeded: false,
  realtime: {
    socket: null,
    topic: null,
    retry: null,
    heartbeat: null,
    joined: false,
    ref: 0,
    failures: 0,
  },
  streamFailures: 0,
  spaceReadTimer: null,
  spaceAnchored: false,
  pulses: [],
  events: [],
  bootstrapAt: 0,
  typingMap: new Map(),
  searchState: {
    scope: "space",
    targetId: "",
    label: "",
    types: new Set(),
    cursor: null,
    loading: false,
    results: [],
    lastQuery: "",
  },
  savedState: {
    collections: [],
    items: [],
    activeCollection: "all",
  },
  dmConversations: [],
  dmRequests: [],
  dm: {
    conversationId: null,
    other: null,
    messages: [],
    pending: [],
    lastId: 0,
    streamController: null,
    streamRetry: null,
    pollTimer: null,
    loading: false,
    loadingOlder: false,
    hasMore: false,
    hasMoreMap: new Map(),
    anchored: false,
    sending: false,
    cache: new Map(),
    drafts: new Map(),
    pendingMedia: [],
    replyTo: null,
    editingId: null,
    requestSeq: 0,
  },
  spaceSeq: 0,
  /* Last rendered snapshot per space, so revisiting one paints instantly. */
  spaceCache: new Map(),
  profileCardId: null,
  profileCache: new Map(),
  memberMenuSeq: 0,
  tempConvs: [],
  tempCooldown: null,
  activeTempConv: null,
  tempStreamController: null,
  tempStreamRetryTimer: null,
  tempTimerInterval: null,
};

const $ = (id) => document.getElementById(id);

const els = {
  boot: $("boot"),

  home: $("home"),
  goCreate: $("go-create"),
  goJoin: $("go-join"),
  auth: $("auth"),
  authForm: $("auth-form"),
  authTitle: $("auth-title"),
  authSub: $("auth-sub"),
  authEmail: $("auth-email"),
  authPassword: $("auth-password"),
  authPasswordField: $("auth-password-field"),
  authPasswordConfirm: $("auth-password-confirm"),
  authConfirmField: $("auth-confirm-field"),
  authUsername: $("auth-username"),
  authUsernameField: $("auth-username-field"),
  authRemember: $("auth-remember"),
  authRememberField: $("auth-remember-field"),
  authError: $("auth-error"),
  authSubmit: $("auth-submit"),
  authLabel: $("auth-label"),
  authSwitch: $("auth-switch"),
  authForgot: $("auth-forgot"),
  authCancel: $("auth-cancel"),
  authVerify: $("auth-verify"),
  authVerifyMsg: $("auth-verify-msg"),
  authResend: $("auth-resend"),
  authResendStatus: $("auth-resend-status"),
  authVerifyBack: $("auth-verify-back"),
  resetDialog: $("reset-dialog"),
  resetForm: $("reset-form"),
  resetPassword: $("reset-password"),
  resetConfirm: $("reset-confirm"),
  resetError: $("reset-error"),
  resetSave: $("reset-save"),
  homeEmail: $("home-email"),
  homeLogout: $("home-logout"),
  homeMine: $("home-mine"),
  homeMineList: $("home-mine-list"),
  homeJoined: $("home-joined"),
  homeJoinedList: $("home-joined-list"),
  homeTitle: $("home-title"),
  homeSub: $("home-sub"),
  homeRecall: $("home-recall"),
  homeRecallNote: $("home-recall-note"),
  homeNew: $("home-new"),

  createScreen: $("create-screen"),
  createForm: $("create-form"),
  spaceName: $("space-name"),
  createName: $("create-name"),
  createError: $("create-error"),
  createSubmit: $("create-submit"),
  createLabel: $("create-label"),
  createBack: $("create-back"),

  gate: $("gate"),
  gateForm: $("join-form"),
  gateError: $("gate-error"),
  gateTitle: $("gate-title"),
  gateSub: $("gate-sub"),
  gateFoot: $("gate-foot"),
  gateOr: $("gate-or"),
  continueBtn: $("continue-btn"),
  continueName: $("continue-name"),
  codeField: $("code-field"),
  joinLabel: $("join-label"),
  joinSubmit: $("join-submit"),
  joinBack: $("join-back"),
  code: $("code"),
  name: $("name"),

  app: $("app"),
  spaceLabel: $("space-label"),
  memberCount: $("member-count"),
  memberList: $("member-list"),
  peopleClose: $("people-close"),
  messages: $("messages"),
  composer: $("composer"),
  composerInput: $("composer-input"),
  sendBtn: $("send-btn"),
  pending: $("pending"),
  pinnedBar: $("pinned-bar"),
  replyBar: $("reply-bar"),
  replyName: $("reply-name"),
  replySnippet: $("reply-snippet"),
  replyCancel: $("reply-cancel"),
  ctxMenu: $("ctx-menu"),
  reactionPicker: $("reaction-picker"),
  fileInput: $("file-input"),
  attachBtn: $("attach-btn"),
  emojiBtn: $("emoji-btn"),
  emojiPanel: $("emoji-panel"),
  emojiGrid: $("emoji-grid"),
  gifBtn: $("gif-btn"),
  gifPanel: $("gif-panel"),

  meBtn: $("me-btn"),
  meMenu: $("me-menu"),
  meInitial: $("me-initial"),
  meName: $("me-name"),
  meRole: $("me-role"),
  logoutBtn: $("logout-btn"),
  shareBtn: $("share-btn"),

  spacesBtn: $("spaces-btn"),
  leaveSpaceBtn: $("leave-space-btn"),
  spacesDialog: $("spaces-dialog"),
  spacesList: $("spaces-list"),
  spacesNote: $("spaces-note"),
  spacesClose: $("spaces-close"),

  renameDialog: $("rename-dialog"),
  renameForm: $("rename-form"),
  renameInput: $("rename-input"),
  renameId: $("rename-id"),
  renameError: $("rename-error"),
  renameSave: $("rename-save"),
  renameClose: $("rename-close"),
  renameCancel: $("rename-cancel"),

  guestModeDialog: $("guest-mode-dialog"),
  guestModeToggle: $("guest-mode-toggle"),
  guestModeError: $("guest-mode-error"),
  guestModeSave: $("guest-mode-save"),
  guestModeClose: $("guest-mode-close"),
  guestModeCancel: $("guest-mode-cancel"),

  shareDialog: $("share-dialog"),
  shareId: $("share-id"),
  shareLink: $("share-link"),
  shareClose: $("share-close"),
  copyId: $("copy-id"),
  copyLink: $("copy-link"),

  toast: $("toast"),

  sidebar: $("sidebar"),
  sidebarToggle: $("sidebar-toggle"),
  sidebarBackdrop: $("sidebar-backdrop"),
  navFriends: $("nav-friends"),
  navSpace: $("nav-space"),
  dmList: $("dm-list"),
  friendList: $("friend-list"),
  spaceList: $("space-list"),
  newDmBtn: $("new-dm-btn"),
  newSpaceBtn: $("new-space-btn"),
  friendsBadge: $("friends-badge"),
  profileBtn: $("profile-btn"),
  profileAvatar: $("profile-avatar"),
  profileName: $("profile-name"),
  profileUsername: $("profile-username"),
  profileSettingsBtn: $("profile-settings-btn"),

  usernameDialog: $("username-dialog"),
  usernameForm: $("username-form"),
  usernameInput: $("username-input"),
  usernameError: $("username-error"),
  usernameSave: $("username-save"),

  friendsDialog: $("friends-dialog"),
  friendsClose: $("friends-close"),
  friendSearch: $("friend-search"),
  friendSearchResults: $("friend-search-results"),
  friendsContent: $("friends-content"),

  navDms: $("nav-dms"),
  dmRequests: $("dm-requests"),
  dmView: $("dm-view"),
  dmEmpty: $("dm-empty"),
  dmThread: $("dm-thread"),
  dmReplyPreview: $("dm-reply-preview"),
  dmReplyName: $("dm-reply-name"),
  dmReplyText: $("dm-reply-text"),
  dmReplyCancel: $("dm-reply-cancel"),
  dmBack: $("dm-back"),
  dmProfileOpen: $("dm-profile-open"),
  dmAvatar: $("dm-avatar"),
  dmName: $("dm-name"),
  dmUsername: $("dm-username"),
  dmStatus: $("dm-status"),
  dmInfo: $("dm-info"),
  dmMessages: $("dm-messages"),
  dmComposer: $("dm-composer"),
  dmPending: $("dm-pending"),
  dmAttach: $("dm-attach"),
  dmEmoji: $("dm-emoji"),
  dmGif: $("dm-gif"),
  dmInput: $("dm-input"),
  dmSend: $("dm-send"),
  dmFileInput: $("dm-file-input"),
  dmEmojiPanel: $("dm-emoji-panel"),
  dmEmojiGrid: $("dm-emoji-grid"),
  dmGifPanel: $("dm-gif-panel"),

  profileCard: $("profile-card"),
  profileCardClose: $("profile-card-close"),
  profileCardBanner: $("profile-card-banner"),
  profileCardAvatar: $("profile-card-avatar"),
  profileCardName: $("profile-card-name"),
  profileCardUsername: $("profile-card-username"),
  profileCardStatus: $("profile-card-status"),
  profileCardBody: $("profile-card-body"),
  profileCardSpaces: $("profile-card-spaces"),
  profileCardActions: $("profile-card-actions"),
  imageViewer: $("image-viewer"),
  imageViewerImg: $("image-viewer-img"),
  imageViewerClose: $("image-viewer-close"),

  settingsBanner: $("settings-banner"),
  settingsBannerUpload: $("settings-banner-upload"),
  settingsBannerRemove: $("settings-banner-remove"),
  settingsPronouns: $("settings-pronouns"),
  settingsLocation: $("settings-location"),
  settingsInterests: $("settings-interests"),
  settingsWebsite: $("settings-website"),
  settingsDob: $("settings-dob"),
  settingsDobExact: $("settings-dob-exact"),
  settingsShowBio: $("settings-show-bio"),
  settingsShowPronouns: $("settings-show-pronouns"),
  settingsShowLocation: $("settings-show-location"),
  settingsShowInterests: $("settings-show-interests"),
  settingsShowWebsite: $("settings-show-website"),
  settingsShowDob: $("settings-show-dob"),
  settingsShowMutual: $("settings-show-mutual"),
  settingsPreviewProfile: $("settings-preview-profile"),
  bannerFile: $("banner-file"),

  settingsDialog: $("settings-dialog"),
  settingsClose: $("settings-close"),
  settingsEmail: $("settings-email"),
  settingsDisplayName: $("settings-display-name"),
  settingsBio: $("settings-bio"),
  settingsUsername: $("settings-username"),
  settingsSaveProfile: $("settings-save-profile"),
  settingsLogout: $("settings-logout"),
  settingsPrivacyFr: $("settings-privacy-fr"),
  settingsPrivacyMsg: $("settings-privacy-msg"),
  settingsPrivacyOnline: $("settings-privacy-online"),
  settingsSound: $("settings-sound"),
  settingsSpaceNotifications: $("settings-space-notifications"),
  settingsAvatar: $("settings-avatar"),
  settingsAvatarUpload: $("settings-avatar-upload"),
  settingsAvatarRemove: $("settings-avatar-remove"),
  settingsHandle: $("settings-handle"),
  settingsPasswordNew: $("settings-password-new"),
  settingsPasswordConfirm: $("settings-password-confirm"),
  settingsPasswordSave: $("settings-password-save"),
  settingsSavePrivacy: $("settings-save-privacy"),
  settingsNotifMessages: $("settings-notif-messages"),
  settingsNotifRequests: $("settings-notif-requests"),
  settingsNotifAccepts: $("settings-notif-accepts"),
  settingsNotifUnread: $("settings-notif-unread"),
  settingsSaveNotifications: $("settings-save-notifications"),
  settingsLayout: $("settings-layout"),
  settingsTheme: $("settings-theme"),
  settingsSaveAppearance: $("settings-save-appearance"),
  settingsAccounts: $("settings-accounts"),
  settingsAddAccount: $("settings-add-account"),

  notifDialog: $("notif-dialog"),
  notifTitle: $("notif-title"),
  notifSub: $("notif-sub"),
  notifBadge: $("notif-badge"),
  notifSound: $("notif-sound"),
  notifStatus: $("notif-status"),
  notifClose: $("notif-close"),
  notifDone: $("notif-done"),
  displayNameDialog: $("display-name-dialog"),
  displayNameTitle: $("display-name-title"),
  displayNameForm: $("display-name-form"),
  displayNameInput: $("display-name-input"),
  displayNameStatus: $("display-name-status"),
  displayNameSave: $("display-name-save"),
  displayNameClose: $("display-name-close"),
  displayNameCancel: $("display-name-cancel"),
  bannedDialog: $("banned-dialog"),
  bannedTitle: $("banned-title"),
  bannedList: $("banned-list"),
  bannedStatus: $("banned-status"),
  bannedClose: $("banned-close"),
  meProfileBtn: $("me-profile-btn"),
  meAccounts: $("me-accounts"),
  meAddAccount: $("me-add-account"),
  avatarFile: $("avatar-file"),
  spaceIconFile: $("space-icon-file"),
  spaceIcon: $("space-icon"),
  spacePictureDialog: $("space-picture-dialog"),
  spacePicturePreview: $("space-picture-preview"),
  spacePictureName: $("space-picture-name"),
  spacePictureHint: $("space-picture-hint"),
  spacePictureError: $("space-picture-error"),
  spacePictureChoose: $("space-picture-choose"),
  spacePictureSave: $("space-picture-save"),
  spacePictureRemove: $("space-picture-remove"),
  spacePictureCancel: $("space-picture-cancel"),
  spacePictureClose: $("space-picture-close"),
  tempConvBtn: $("temp-conv-btn"),
  tempConvBar: $("temp-conv-bar"),
  tempRoomBanner: $("temp-room-banner"),
  tempRoomName: $("temp-room-name"),
  tempRoomMeta: $("temp-room-meta"),
  tempRoomDesc: $("temp-room-desc"),
  tempRoomDelete: $("temp-room-delete"),
  tempRoomExit: $("temp-room-exit"),
  tempConvDialog: $("temp-conv-dialog"),
  tempConvClose: $("temp-conv-close"),
  tempConvAvailability: $("temp-conv-availability"),
  tempConvForm: $("temp-conv-form"),
  tempConvName: $("temp-conv-name"),
  tempConvDesc: $("temp-conv-desc"),
  tempConvError: $("temp-conv-error"),
  tempConvSubmit: $("temp-conv-submit"),
  tempConvCancel: $("temp-conv-cancel"),
  pollBtn: $("poll-btn"),
  pollDialog: $("poll-dialog"),
  pollClose: $("poll-close"),
  pollForm: $("poll-form"),
  pollQuestion: $("poll-question"),
  pollOptionsList: $("poll-options-list"),
  pollAddOption: $("poll-add-option"),
  pollMulti: $("poll-multi"),
  pollExpiry: $("poll-expiry"),
  pollError: $("poll-error"),
  pollSubmit: $("poll-submit"),
  pollCancel: $("poll-cancel"),
  navCatchup: $("nav-catchup"),
  catchupBadge: $("catchup-badge"),
  navSaved: $("nav-saved"),
  searchBtn: $("search-btn"),
  pulseBtn: $("pulse-btn"),
  dmSearchBtn: $("dm-search-btn"),
  pulseBar: $("pulse-bar"),
  spaceTyping: $("space-typing"),
  dmTyping: $("dm-typing"),
  jumpLatestBar: $("jump-latest-bar"),
  jumpLatestBtn: $("jump-latest-btn"),
  dmJumpLatestBar: $("dm-jump-latest-bar"),
  dmJumpLatestBtn: $("dm-jump-latest-btn"),
  searchDialog: $("search-dialog"),
  searchScopePill: $("search-scope-pill"),
  searchClose: $("search-close"),
  searchForm: $("search-form"),
  searchQuery: $("search-query"),
  searchSubmit: $("search-submit"),
  searchSender: $("search-sender"),
  searchFrom: $("search-from"),
  searchTo: $("search-to"),
  searchReset: $("search-reset"),
  searchTypes: $("search-types"),
  searchStatus: $("search-status"),
  searchResults: $("search-results"),
  searchMore: $("search-more"),
  savedDialog: $("saved-dialog"),
  savedClose: $("saved-close"),
  savedCollections: $("saved-collections"),
  savedNewColBtn: $("saved-new-col-btn"),
  savedSearch: $("saved-search"),
  savedColActions: $("saved-col-actions"),
  savedRenameCol: $("saved-rename-col"),
  savedDeleteCol: $("saved-delete-col"),
  savedStatus: $("saved-status"),
  savedList: $("saved-list"),
  pulseDialog: $("pulse-dialog"),
  pulseClose: $("pulse-close"),
  pulsePresets: $("pulse-presets"),
  pulseForm: $("pulse-form"),
  pulseEmoji: $("pulse-emoji"),
  pulseText: $("pulse-text"),
  pulseDuration: $("pulse-duration"),
  pulseError: $("pulse-error"),
  pulseSubmit: $("pulse-submit"),
  pulseDialogList: $("pulse-dialog-list"),
  catchupDialog: $("catchup-dialog"),
  catchupSummary: $("catchup-summary"),
  catchupRefresh: $("catchup-refresh"),
  catchupClose: $("catchup-close"),
  catchupList: $("catchup-list"),
  navReminders: $("nav-reminders"),
  remindersBadge: $("reminders-badge"),
  eventsBtn: $("events-btn"),
  netBanner: $("net-banner"),
  netBannerText: $("net-banner-text"),
  netRetryBtn: $("net-retry-btn"),
  draftClearBtn: $("draft-clear-btn"),
  dmDraftClearBtn: $("dm-draft-clear-btn"),
  notifLevel: $("notif-level"),
  settingsDndEnabled: $("settings-dnd-enabled"),
  settingsDndStart: $("settings-dnd-start"),
  settingsDndEnd: $("settings-dnd-end"),
  settingsAccent: $("settings-accent"),
  settingsAccentSwatches: $("settings-accent-swatches"),
  themePreview: $("theme-preview"),
  remindersDialog: $("reminders-dialog"),
  remindersStatus: $("reminders-status"),
  remindersClose: $("reminders-close"),
  remindersList: $("reminders-list"),
  navScheduled: $("nav-scheduled"),
  scheduledDialog: $("scheduled-dialog"),
  scheduledStatus: $("scheduled-status"),
  scheduledClose: $("scheduled-close"),
  scheduledList: $("scheduled-list"),
  scheduledEditDialog: $("scheduled-edit-dialog"),
  scheduledEditMeta: $("scheduled-edit-meta"),
  scheduledEditForm: $("scheduled-edit-form"),
  scheduledEditBody: $("scheduled-edit-body"),
  scheduledEditAt: $("scheduled-edit-at"),
  scheduledEditError: $("scheduled-edit-error"),
  scheduledEditSubmit: $("scheduled-edit-submit"),
  scheduledEditClose: $("scheduled-edit-close"),
  scheduledEditCancel: $("scheduled-edit-cancel"),
  reminderCreateDialog: $("reminder-create-dialog"),
  remCreatePreview: $("rem-create-preview"),
  remCreateClose: $("rem-create-close"),
  remPresets: $("rem-presets"),
  remCreateForm: $("rem-create-form"),
  remCreateAt: $("rem-create-at"),
  remCreateNote: $("rem-create-note"),
  remCreateSubmit: $("rem-create-submit"),
  eventsDialog: $("events-dialog"),
  eventsClose: $("events-close"),
  eventsForm: $("events-form"),
  eventsTitle: $("events-title"),
  eventsStarts: $("events-starts"),
  eventsLocation: $("events-location"),
  eventsDesc: $("events-desc"),
  eventsError: $("events-error"),
  eventsSubmit: $("events-submit"),
  eventsList: $("events-list"),
};

/* ---------------------------------------------------------------- storage */

function readStore(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage can be blocked; the cookie still carries the session */
  }
}

function readMap(key) {
  try {
    const raw = localStorage.getItem(key);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writeMap(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be blocked; this device then signs in again */
  }
}

/* ------------------------------------------------------------------- auth */

let authState = readAuth();
let authConfig = null;

function readAuth() {
  try {
    const raw = localStorage.getItem(AUTH_KEY) || sessionStorage.getItem(AUTH_KEY);
    const value = raw ? JSON.parse(raw) : null;
    if (!value || !value.access_token || !value.refresh_token) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * "Remember me" decides where the active session lives: a remembered session
 * goes to localStorage (survives restarts), an unremembered one only to
 * sessionStorage (ends when the tab/app closes). No password is ever stored.
 */
function writeAuth(value) {
  authState = value;
  try {
    localStorage.removeItem(AUTH_KEY);
    sessionStorage.removeItem(AUTH_KEY);
    if (value) {
      const target = value.remember === false ? sessionStorage : localStorage;
      target.setItem(AUTH_KEY, JSON.stringify(value));
    }
  } catch {
    /* storage can be blocked; the session then lasts until a reload */
  }
}

/* ------------------------------------------------------- saved accounts */

const ACCOUNTS_KEY = "cove.accounts.v1";

function readAccounts() {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (!data || typeof data !== "object" || !data.accounts || typeof data.accounts !== "object") {
      return { accounts: {} };
    }
    return data;
  } catch {
    return { accounts: {} };
  }
}

function writeAccounts(data) {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(data));
  } catch {
    /* switching then needs a fresh sign-in */
  }
}

/** Keeps a copy of the session so it can be restored without the password. */
function rememberSession(session, profile) {
  if (!session?.user?.id || !session.refresh_token || session.remember === false) return;
  const registry = readAccounts();
  const previous = registry.accounts[session.user.id] || {};
  registry.accounts[session.user.id] = {
    session,
    profile: {
      ...(previous.profile || {}),
      ...(profile || {}),
      id: session.user.id,
      email: session.user.email || previous.profile?.email || "",
    },
    savedAt: Date.now(),
  };
  writeAccounts(registry);
}

function forgetRemembered(id) {
  if (!id) return;
  const registry = readAccounts();
  if (!registry.accounts[id]) return;
  delete registry.accounts[id];
  writeAccounts(registry);
}

function savedAccounts() {
  const registry = readAccounts();
  return Object.values(registry.accounts)
    .filter((entry) => entry?.session?.refresh_token && entry?.session?.user?.id)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

const accountEmail = () => authState?.user?.email || "";
const accountId = () => authState?.user?.id || "";

const CONFIG_CACHE_KEY = "cove.config.v1";

async function authConfigOnce() {
  if (authConfig) return authConfig;
  const cachedRaw = readStore(CONFIG_CACHE_KEY);
  if (cachedRaw) {
    try {
      const parsed = JSON.parse(cachedRaw);
      if (parsed && parsed.url) {
        authConfig = parsed;
        api("/config", { auth: false, space: "" }).then((fresh) => {
          const next = {
            url: String(fresh.supabaseUrl || "").replace(/\/+$/, ""),
            key: fresh.supabaseAnonKey || "",
            configured: Boolean(fresh.configured),
          };
          authConfig = next;
          writeStore(CONFIG_CACHE_KEY, JSON.stringify(next));
        }).catch(() => undefined);
        return authConfig;
      }
    } catch {}
  }
  const data = await api("/config", { auth: false, space: "" });
  authConfig = {
    url: String(data.supabaseUrl || "").replace(/\/+$/, ""),
    key: data.supabaseAnonKey || "",
    configured: Boolean(data.configured),
  };
  writeStore(CONFIG_CACHE_KEY, JSON.stringify(authConfig));
  return authConfig;
}

const AUTH_MESSAGES = [
  [/invalid login credentials/i, "That email and password don't match an account."],
  [/email not confirmed/i, "Confirm your email first — open the link we sent you, then log in."],
  [/user already registered/i, "That email already has an account. Log in instead."],
  [/password should be at least/i, "Your password needs at least 6 characters."],
  [/unable to validate email|invalid email|invalid format/i, "That email address doesn't look right."],
  [/over_email_send_rate_limit|email.*rate limit/i, "Email sending is rate-limited by Supabase's default mailer. Configure custom SMTP (see setup guide) or wait about an hour."],
  [/rate limit|too many requests|only request this/i, "Too many attempts. Wait a minute, then try again."],
  [/same password/i, "Pick a password you haven't used before."],
  [/session|jwt|token/i, "Your session expired. Log in again."],
];

function authErrorMessage(raw, status) {
  const text = String(raw || "");
  for (const [pattern, message] of AUTH_MESSAGES) {
    if (pattern.test(text)) return message;
  }
  return text || `Authentication failed (${status}).`;
}

async function supabaseAuth(path, { method = "POST", body, token, query = "" } = {}) {
  const cfg = await authConfigOnce();
  if (!cfg.configured) throw new Error("Cove isn't connected to its login service yet.");

  let response;
  try {
    response = await fetch(`${cfg.url}/auth/v1${path}${query}`, {
      method,
      headers: {
        apikey: cfg.key,
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Couldn't reach the login service. Check your connection.");
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const raw = data?.msg || data?.error_description || data?.error || data?.message;
    const error = new Error(authErrorMessage(raw, response.status));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data ?? {};
}

function adoptSession(data, email, remember = true) {
  const seconds = Number(data.expires_in ?? 3600) || 3600;
  writeAuth({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + seconds * 1000,
    user: {
      id: data.user?.id || authState?.user?.id || "",
      email: data.user?.email || email || accountEmail(),
    },
    remember: remember !== false,
  });
  rememberSession(authState);
}

async function signUpWithEmail(email, password) {
  const check = await api("/auth/email-check", {
    method: "POST",
    body: { email },
    space: "",
    auth: false,
  });
  if (!check.allowed) {
    const error = new Error(check.error || "That email address can't be used.");
    error.code = check.code;
    throw error;
  }
  const data = await supabaseAuth("/signup", { body: { email, password } });
  if (data.access_token) {
    adoptSession(data, email);
    return { signedIn: true };
  }
  return { signedIn: false };
}

async function signInWithEmail(email, password, remember) {
  const data = await supabaseAuth("/token", {
    query: "?grant_type=password",
    body: { email, password },
  });
  adoptSession(data, email, remember);
  return data;
}

let refreshInFlight = null;

async function refreshSession() {
  if (!authState?.refresh_token) return null;
  if (refreshInFlight) return refreshInFlight;
  const email = accountEmail();
  const remember = authState.remember;
  const tokenUsed = authState.refresh_token;
  refreshInFlight = (async () => {
    try {
      const data = await supabaseAuth("/token", {
        query: "?grant_type=refresh_token",
        body: { refresh_token: tokenUsed },
      });
      adoptSession(data, email, remember);
      return authState?.access_token || null;
    } catch (error) {
      // Only clear stored session when Supabase explicitly rejects the refresh token.
      if (error?.status === 400 || error?.status === 401 || error?.status === 403) {
        writeAuth(null);
      }
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function currentToken() {
  if (!authState) return null;
  if (authState.expires_at - 60_000 > Date.now()) return authState.access_token;
  return refreshSession();
}

async function requestPasswordReset(email) {
  await supabaseAuth("/recover", { body: { email } });
}

async function resendVerificationEmail(email) {
  await supabaseAuth("/resend", { body: { type: "signup", email } });
}

let resendCooldownTimer = null;
function startResendCooldown(seconds = 60) {
  clearInterval(resendCooldownTimer);
  let remaining = seconds;
  els.authResend.disabled = true;
  const update = () => {
    els.authResend.textContent = remaining > 0 ? `Resend in ${remaining}s` : "Resend verification email";
    if (remaining <= 0) {
      els.authResend.disabled = false;
      clearInterval(resendCooldownTimer);
      resendCooldownTimer = null;
      return;
    }
    remaining -= 1;
  };
  update();
  resendCooldownTimer = setInterval(update, 1000);
}

function showVerify(email) {
  onlyScreen(els.auth);
  els.authTitle.textContent = "Check your email";
  els.authSub.textContent = "One more step: confirm the link we sent you, then log in.";
  [els.authEmail.parentElement, els.authPasswordField, els.authConfirmField, els.authUsernameField, els.authRememberField, els.authSubmit, els.authSwitch, els.authForgot].forEach((el) => el && el.classList.add("is-hidden"));
  els.authVerify.classList.remove("is-hidden");
  els.authVerifyMsg.textContent = `We sent a confirmation link to ${email}. Open it to finish signing up.`;
  els.authResendStatus.hidden = true;
  startResendCooldown(60);
}

async function updatePassword(password) {
  const token = await currentToken();
  if (!token) throw new Error("Open the reset link from your email again.");
  await supabaseAuth("/user", { method: "PUT", token, body: { password } });
}

async function signOut() {
  stopRealtime();
  stopPresence();
  const token = authState?.access_token;
  if (token) {
    // Clear only this device; another signed-in device keeps the account online.
    fetch("/api/presence/offline", {
      method: "POST",
      keepalive: true,
      headers: {
        authorization: `Bearer ${token}`,
        "x-cove-device": coveDeviceId(),
        "x-cove-platform": PLATFORM,
        "content-type": "application/json",
      },
      body: "{}",
    }).catch(() => undefined);
  }
  writeAuth(null);
  if (token) supabaseAuth("/logout", { token }).catch(() => undefined);
}

let presenceTimer = null;
let presenceViewTimer = null;

function presencePing() {
  if (!authState) return;
  api("/presence", { method: "POST", space: "", body: { deviceId: coveDeviceId() } }).catch(() => undefined);
}

function presenceVisibility() {
  if (!document.hidden) presencePing();
}

function startPresence() {
  if (presenceTimer || !authState) return;
  presencePing();
  presenceTimer = setInterval(presencePing, 50000);
  // Presence in the lists is refreshed once a minute, and stale entries flip
  // offline locally in between; no per-view polling is needed.
  presenceViewTimer = setInterval(() => {
    if (!authState || document.hidden) return;
    refreshFriends();
    renderDmHeader();
    renderDmSidebar();
  }, 60000);
  document.addEventListener("visibilitychange", presenceVisibility);
  window.addEventListener("online", presencePing);
}

function stopPresence() {
  if (presenceTimer) clearInterval(presenceTimer);
  if (presenceViewTimer) clearInterval(presenceViewTimer);
  presenceTimer = null;
  presenceViewTimer = null;
  document.removeEventListener("visibilitychange", presenceVisibility);
  window.removeEventListener("online", presencePing);
}

/* -------------------------------------------------------------------- api */

const inFlightGets = new Map();

async function api(path, { method = "GET", body, space = state.slug, auth = true, retry = true, query = null } = {}) {
  let url = space
    ? `/api${path}${path.includes("?") ? "&" : "?"}space=${encodeURIComponent(space)}`
    : `/api${path}`;
  if (query) {
    const qs = new URLSearchParams(query).toString();
    url += (url.includes("?") ? "&" : "?") + qs;
  }

  const dedupeKey = method === "GET" && retry ? `${url}|${accountId()}` : null;
  if (dedupeKey && inFlightGets.has(dedupeKey)) {
    return inFlightGets.get(dedupeKey);
  }

  const run = async () => {
    const headers = { "x-cove-platform": PLATFORM };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth) {
      const token = state.guestToken || (await currentToken());
      if (token) headers.authorization = `Bearer ${token}`;
    }

    let res;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "same-origin",
      });
    } catch (networkErr) {
      updateNetworkStatus(navigator.onLine === false ? "offline" : "reconnecting");
      const err = new Error(navigator.onLine === false
        ? "You're offline — check your connection."
        : "Network error — couldn't reach Cove.");
      err.isNetwork = true;
      throw err;
    }

    updateNetworkStatus("online");

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    // A guest has no refresh token. Account-only endpoints answer 401 for a
    // guest, and that must not end the guest session.
    if (res.status === 401 && auth && retry && !state.guestToken) {
      const fresh = await refreshSession();
      if (fresh) return api(path, { method, body, space, auth, retry: false, query });
      writeAuth(null);
      showAuth("login", "Please log in again.");
    }

    if (!res.ok) {
      const error = new Error((data && data.error) || "Something went wrong.");
      error.status = res.status;
      throw error;
    }
    return data ?? {};
  };

  if (!dedupeKey) return run();
  const promise = run().finally(() => inFlightGets.delete(dedupeKey));
  inFlightGets.set(dedupeKey, promise);
  return promise;
}

/* ---------------------------------------------------------------- helpers */

let toastTimer = null;
function toast(text) {
  els.toast.textContent = text;
  els.toast.classList.remove("is-hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add("is-hidden"), 2400);
}

/* A short two-note chime generated in the browser. It is original, not a
 * copied Discord asset, and the same sound is shared by spaces and friends. */
let notificationAudio = null;
function notificationAudioContext() {
  if (!notificationAudio) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    notificationAudio = new Ctor();
  }
  if (notificationAudio.state === "suspended") notificationAudio.resume().catch(() => undefined);
  return notificationAudio;
}

function unlockNotificationAudio() {
  notificationAudioContext();
}
document.addEventListener("pointerdown", unlockNotificationAudio, { once: true });
document.addEventListener("keydown", unlockNotificationAudio, { once: true });

function playNotificationSound() {
  if (state.profile && state.profile.sound === false) return;
  const ctx = notificationAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime;
    for (const [index, frequency] of [880, 1174.66].entries()) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = start + index * 0.085;
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.075, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.17);
    }
  } catch { /* audio is a nicety; never block messaging */ }
}

function markNotificationSeen(key) {
  state.notifiedSpace.add(key);
  if (state.notifiedSpace.size > 2000) {
    const oldest = state.notifiedSpace.values().next().value;
    state.notifiedSpace.delete(oldest);
  }
}

function isQuietHoursActive(profile) {
  if (!profile?.dndEnabled) return false;
  const start = String(profile.dndStart || "22:00");
  const end = String(profile.dndEnd || "07:00");
  const m1 = start.match(/^(\d{2}):(\d{2})$/);
  const m2 = end.match(/^(\d{2}):(\d{2})$/);
  if (!m1 || !m2) return false;
  const d = new Date();
  const cur = d.getHours() * 60 + d.getMinutes();
  const sMin = Number(m1[1]) * 60 + Number(m1[2]);
  const eMin = Number(m2[1]) * 60 + Number(m2[2]);
  if (sMin === eMin) return true;
  if (sMin < eMin) return cur >= sMin && cur < eMin;
  return cur >= sMin || cur < eMin;
}

function messageMentionsMe(message) {
  const body = String(message?.body || "").toLowerCase();
  if (!body) return false;
  const checks = [
    state.profile?.username ? `@${state.profile.username.toLowerCase()}` : "",
    state.profile?.displayName ? `@${state.profile.displayName.toLowerCase()}` : "",
    state.user?.name ? `@${state.user.name.toLowerCase()}` : "",
    "@everyone",
  ].filter(Boolean);
  return checks.some((needle) => body.includes(needle));
}

function notifySpaceMessage(message) {
  if (!message || message.user_id === state.user?.id) return;
  const key = `${state.slug}:${message.id}`;
  if (state.notifiedSpace.has(key)) return;
  markNotificationSeen(key);
  if (state.profile?.notif && state.profile.notif.unread === false) return;
  const pref = spacePref(state.slug);
  if (!pref.sound || pref.level === "muted") return;
  if (pref.level === "mentions" && !messageMentionsMe(message)) return;
  if (isQuietHoursActive(state.profile)) return;
  playNotificationSound();
}

function notifyFriendMessage(message, conversationId = state.dm.conversationId, accountId = state.dm.other?.id) {
  if (!message || message.mine || !conversationId || !accountId) return;
  const key = `${conversationId}:${message.id}`;
  if (state.notifiedFriend.has(key)) return;
  state.notifiedFriend.add(key);
  if (state.notifiedFriend.size > 2000) {
    const oldest = state.notifiedFriend.values().next().value;
    state.notifiedFriend.delete(oldest);
  }
  if (state.profile?.notif && state.profile.notif.messages === false) return;
  const pref = friendPref(accountId);
  if (!pref.sound || pref.level === "muted") return;
  if (isQuietHoursActive(state.profile)) return;
  playNotificationSound();
}

/* The DM stream only exists for the open conversation. This checks the inbox
 * snapshot so a friend's new message can chime while the user is in a space. */
function syncFriendConversationNotifications(conversations) {
  if (!Array.isArray(conversations)) return;
  if (!state.friendNotifySeeded) {
    for (const conversation of conversations) {
      const last = conversation.lastMessage;
      if (last) state.friendNotifyWatermark.set(String(conversation.id), Number(last.createdAt) || 0);
    }
    state.friendNotifySeeded = true;
    return;
  }
  for (const conversation of conversations) {
    const last = conversation.lastMessage;
    if (!last || last.mine || !conversation.other?.id) continue;
    const createdAt = Number(last.createdAt) || 0;
    const previous = Number(state.friendNotifyWatermark.get(String(conversation.id)) || 0);
    if (!createdAt || createdAt <= previous) continue;
    state.friendNotifyWatermark.set(String(conversation.id), createdAt);
    notifyFriendMessage(
      { ...last, id: last.id ?? createdAt },
      conversation.id,
      conversation.other.id,
    );
  }
}

const initial = (name) => (name || "?").trim().charAt(0).toUpperCase() || "?";

function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(ts) === dayKey(today.getTime())) return "Today";
  if (dayKey(ts) === dayKey(yesterday.getTime())) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: d.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

function timeLabel(ts) {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function sizeLabel(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function spaceAvatarEl(name, url, extraClass = "") {
  const span = document.createElement("span");
  span.className = `space-avatar${extraClass ? ` ${extraClass}` : ""}`;
  if (!url) {
    span.textContent = initial(name || "Space");
    return span;
  }
  {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    img.decoding = "async";
    img.addEventListener("error", () => {
      img.remove();
      span.textContent = initial(name || "Space");
    });
    span.append(img);
  }
  return span;
}

/** Keeps every place a space picture appears in sync after a local edit. */
function updateSpaceIcon(slug, iconUrl) {
  state.spaces = (state.spaces || []).map((space) =>
    space.id === slug ? { ...space, iconUrl: iconUrl || null } : space,
  );
  if (state.space?.id === slug) state.space = { ...state.space, iconUrl: iconUrl || null };
  renderSidebarSpaces();
  if (els.spacesDialog?.open) renderSpaces();
  renderSpaceIcon();
}

function avatarEl(name, color, url) {
  const span = document.createElement("span");
  span.className = "avatar";
  span.style.background = color || "#8b7cff";
  span.textContent = initial(name);
  if (url) setAvatarImage(span, name, url, color);
  return span;
}

/** Fills an existing .avatar node with a picture, or falls back to initials. */
function setAvatarImage(node, name, url, color) {
  if (!node) return;
  node.replaceChildren();
  node.style.background = color || "#8b7cff";
  node.classList.toggle("avatar--img", Boolean(url));
  if (!url) {
    node.textContent = initial(name);
    return;
  }
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  img.addEventListener("error", () => {
    img.remove();
    node.classList.remove("avatar--img");
    node.textContent = initial(name);
  });
  node.append(img);
}

async function uploadImage(path, file, retry = true) {
  const token = await currentToken();
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": file.type || "application/octet-stream",
    },
    body: file,
    credentials: "same-origin",
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.status === 401 && retry) {
    const fresh = await refreshSession();
    if (fresh) return uploadImage(path, file, false);
  }
  if (!res.ok) throw new Error((data && data.error) || "Couldn't upload that picture.");
  return data ?? {};
}

function button(label, className, onClick) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.textContent = label;
  el.addEventListener("click", onClick);
  return el;
}

/* ------------------------------------------------------------------ render */

/**
 * A file read needs a credential, but an <img> or <video> cannot send headers.
 * The credential rides the URL as ?t= instead.
 */
function mediaHref(url) {
  if (!url || (!url.startsWith("/api/files/") && !url.startsWith("/api/dm-files/"))) return url;
  const token = authState?.access_token;
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}t=${encodeURIComponent(token)}`;
}

function mediaBlock(media) {
  const wrap = document.createElement("div");
  wrap.className = "msg__media";

  for (const item of media) {
    const href = mediaHref(item.url || `/api/files/${item.key}`);

    if (item.kind === "image" || item.kind === "gif") {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "msg__image-btn";
      const img = document.createElement("img");
      img.src = item.kind === "gif" ? item.preview || href : href;
      img.alt = item.name || "image";
      img.loading = "lazy";
      link.append(img);
      link.addEventListener("click", () => openImage(item.kind === "gif" ? item.url || href : href, item.name || "Image"));
      wrap.append(link);
      continue;
    }

    if (item.kind === "video") {
      const video = document.createElement("video");
      video.src = href;
      video.controls = true;
      video.preload = "metadata";
      video.playsInline = true;
      wrap.append(video);
      continue;
    }

    if (item.kind === "audio") {
      const audio = document.createElement("audio");
      audio.src = href;
      audio.controls = true;
      audio.preload = "metadata";
      const speed = button("1×", "btn btn--ghost btn--small", () => {
        const rates = [1, 1.5, 2, 0.75];
        const next = rates[(rates.indexOf(audio.playbackRate) + 1) % rates.length] ?? 1;
        audio.playbackRate = next;
        speed.textContent = `${next}×`;
      });
      speed.title = "Playback speed";
      wrap.append(audio, speed);
      continue;
    }

    const chip = document.createElement("a");
    chip.className = "file-chip";
    chip.href = href;
    chip.download = item.name || "file";
    chip.target = "_blank";
    chip.rel = "noreferrer noopener";

    const icon = document.createElement("b");
    icon.textContent = "▤";
    const label = document.createElement("span");
    label.textContent = item.name || "file";
    chip.append(icon, label);
    if (item.size) {
      const size = document.createElement("em");
      size.textContent = sizeLabel(item.size);
      chip.append(size);
    }
    wrap.append(chip);
  }

  return wrap;
}

function editBox(message) {
  const box = document.createElement("div");
  box.className = "msg__edit";

  const input = document.createElement("textarea");
  input.className = "msg__edit-input";
  input.rows = 2;
  input.value = message.body;
  input.maxLength = 4000;

  const actions = document.createElement("div");
  actions.className = "msg__edit-actions";

  const cancel = button("Cancel", "btn btn--ghost btn--small", () => {
    state.editingId = null;
    renderThread();
  });

  const save = button("Save", "btn btn--primary btn--small", async () => {
    const body = input.value.trim();
    if (!body && !message.media.length) {
      toast("Message can't be empty.");
      return;
    }
    save.disabled = true;
    try {
      const endpoint = state.activeTempConv
        ? `/temp-conversations/${state.activeTempConv.id}/messages/${message.id}`
        : `/messages/${message.id}`;
      const data = await api(endpoint, { method: "PATCH", body: { body } });
      const index = state.messages.findIndex((m) => m.id === message.id);
      if (index !== -1) state.messages[index] = data.message;
      state.editingId = null;
      renderThread();
    } catch (error) {
      save.disabled = false;
      if (error.status === 401) handleLostAccess();
      else toast(error.message);
    }
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      save.click();
    }
    if (event.key === "Escape") cancel.click();
  });

  actions.append(save, cancel);
  box.append(input, actions);
  setTimeout(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, 0);

  return box;
}

/* -------------------------------------------------------- menus and actions */

const QUICK_REACTS = ["👍", "❤️", "😂", "🔥", "😮", "😢", "🎉"];

/* Full reaction palette behind the menu's "+" button. Each entry is
 * "emoji:search keywords" so the picker can be searched by name. */
const EMOJI_CATEGORIES = [
  {
    id: "smileys",
    label: "Smileys",
    emojis: [
      "😀:grin happy smile", "😃:smile happy grin", "😄:smile laugh happy",
      "😁:grin beaming", "😆:laugh squint", "😅:sweat smile relief",
      "😂:joy laugh tears", "🤣:rofl laugh tears", "🙂:smile",
      "🙃:upside down", "😉:wink", "😊:blush smile",
      "😇:halo angel", "🥰:love hearts smile", "😍:heart eyes love",
      "🤩:star struck wow", "😘:kiss", "😋:yum tasty",
      "😛:tongue", "😜:wink tongue crazy", "🤪:zany crazy",
      "🤔:think thinking", "🤫:shush quiet", "🤭:giggle hand mouth",
      "🤗:hug", "🤐:zip", "😐:neutral",
      "😑:expressionless", "😶:no mouth speechless", "😏:smirk",
      "😒:unamused", "🙄:eye roll", "😬:grimace",
      "😴:sleep", "😷:mask sick", "🤒:sick fever",
      "🤢:nausea sick", "🤮:vomit sick", "🥵:hot sweating",
      "🥶:cold freezing", "😵:dizzy", "🤯:mind blown shock",
      "🥳:party celebrate", "😎:cool sunglasses", "🤓:nerd",
      "🧐:monocle", "😕:confused", "😟:worried",
      "🙁:frown sad", "😮:surprised wow", "😲:astonished",
      "😳:flushed", "🥺:plead puppy", "😢:cry sad",
      "😭:sob cry", "😱:scream fear", "😖:confounded",
      "😞:disappointed", "😓:sweat", "😩:weary",
      "😫:tired", "🥱:yawn", "😤:triumph huff",
      "😡:rage angry", "😠:angry", "🤬:cursing swearing",
      "😈:devil", "💀:skull dead", "💩:poop",
      "🤡:clown", "👻:ghost", "👽:alien",
      "🤖:robot",
    ],
  },
  {
    id: "people",
    label: "People",
    emojis: [
      "👋:wave hello hi", "🤚:raised back hand", "🖐:hand fingers",
      "✋:raised hand", "🖖:vulcan spock", "👌:ok",
      "🤌:pinch", "🤏:small pinch", "✌️:peace victory",
      "🤞:fingers crossed luck", "🤟:love you", "🤘:rock",
      "🤙:call me", "👈:point left", "👉:point right",
      "👆:point up", "👇:point down", "☝️:point up one",
      "👍:thumbs up like yes", "👎:thumbs down dislike no", "✊:fist",
      "👊:punch", "🤛:fist left", "🤜:fist right",
      "👏:clap applause", "🙌:raise hands hooray", "👐:open hands",
      "🤲:palms", "🤝:handshake deal", "🙏:pray thanks please",
      "💪:muscle strong", "🦾:mechanical arm", "🦵:leg",
      "🦶:foot", "👂:ear", "👃:nose",
      "🧠:brain", "🫀:heart organ", "🦷:tooth",
      "👀:eyes look", "👁:eye", "👅:tongue",
      "👄:lips", "💋:kiss mark", "🫶:heart hands love",
    ],
  },
  {
    id: "animals",
    label: "Animals",
    emojis: [
      "🐶:dog", "🐱:cat", "🐭:mouse",
      "🐹:hamster", "🐰:rabbit bunny", "🦊:fox",
      "🐻:bear", "🐼:panda", "🐨:koala",
      "🐯:tiger", "🦁:lion", "🐮:cow",
      "🐷:pig", "🐸:frog", "🐵:monkey",
      "🙈:see no evil monkey", "🙉:hear no evil monkey", "🙊:speak no evil monkey",
      "🐔:chicken", "🐧:penguin", "🐦:bird",
      "🐤:chick", "🦆:duck", "🦅:owl eagle",
      "🦉:owl", "🦇:bat", "🐺:wolf",
      "🐗:boar", "🐴:horse", "🦄:unicorn",
      "🐝:bee", "🦋:butterfly", "🐌:snail",
      "🐞:ladybug", "🐜:ant", "🕷:spider",
      "🦂:scorpion", "🐢:turtle", "🐍:snake",
      "🦎:lizard", "🦖:dinosaur", "🐙:octopus",
      "🦑:squid", "🦐:shrimp", "🦀:crab",
      "🐡:blowfish", "🐠:fish", "🐟:fish",
      "🐬:dolphin", "🐳:whale", "🦈:shark",
      "🐊:crocodile", "🐘:elephant", "🦒:giraffe",
      "🐪:camel", "🐑:sheep", "🦌:deer",
      "🦃:turkey", "🦚:peacock", "🦜:parrot",
      "🕊:dove peace", "🐇:rabbit", "🦔:hedgehog",
    ],
  },
  {
    id: "food",
    label: "Food",
    emojis: [
      "🍏:apple green", "🍎:apple red", "🍐:pear",
      "🍊:orange", "🍋:lemon", "🍌:banana",
      "🍉:watermelon", "🍇:grapes", "🍓:strawberry",
      "🫐:blueberries", "🍒:cherries", "🍑:peach",
      "🥭:mango", "🍍:pineapple", "🥥:coconut",
      "🥝:kiwi", "🍅:tomato", "🍆:eggplant",
      "🥑:avocado", "🥦:broccoli", "🥬:lettuce",
      "🥒:cucumber", "🌶:pepper spicy", "🌽:corn",
      "🥕:carrot", "🧄:garlic", "🧅:onion",
      "🥔:potato", "🍠:sweet potato", "🥐:croissant",
      "🥯:bagel", "🍞:bread", "🥖:baguette",
      "🥨:pretzel", "🧀:cheese", "🥚:egg",
      "🍳:cooking egg", "🥞:pancakes", "🧇:waffle",
      "🥓:bacon", "🥩:steak meat", "🍗:chicken leg",
      "🍔:burger", "🍟:fries", "🍕:pizza",
      "🌭:hotdog", "🥪:sandwich", "🥙:falafel wrap",
      "🌮:taco", "🌯:burrito", "🥗:salad",
      "🥘:paella pan", "🍝:pasta", "🍜:noodles ramen",
      "🍲:stew", "🍛:curry", "🍣:sushi",
      "🍱:bento", "🥟:dumpling", "🍤:fried shrimp",
      "🍙:rice ball", "🍚:rice", "🍥:fish cake",
      "🥮:mooncake", "🍢:skewer", "🍡:dango",
      "🍧:shaved ice", "🍨:ice cream", "🍦:soft serve",
      "🥧:pie", "🧁:cupcake", "🍰:cake",
      "🎂:birthday cake", "🍮:custard", "🍭:lollipop",
      "🍬:candy", "🍫:chocolate", "🍿:popcorn",
      "🍩:donut", "🍪:cookie", "🥜:peanuts",
      "🍯:honey", "🥛:milk", "☕:coffee",
      "🍵:tea", "🧃:juice", "🥤:soda",
      "🧋:bubble tea", "🍺:beer", "🍻:beers cheers",
      "🥂:champagne cheers", "🍷:wine", "🥃:whiskey",
      "🍸:cocktail", "🍹:tropical drink", "🍾:champagne bottle",
    ],
  },
  {
    id: "activities",
    label: "Activities",
    emojis: [
      "⚽:soccer football", "🏀:basketball", "🏈:football",
      "⚾:baseball", "🥎:softball", "🎾:tennis",
      "🏐:volleyball", "🏉:rugby", "🥏:frisbee",
      "🎱:pool billiards", "🏓:ping pong", "🏸:badminton",
      "🏒:hockey", "🏑:field hockey", "🥍:lacrosse",
      "🏏:cricket", "🥅:goal net", "⛳:golf",
      "🎣:fishing", "🤿:diving", "🥊:boxing",
      "🥋:karate", "🎽:running shirt", "🛹:skateboard",
      "🛼:roller skate", "🛷:sled", "⛸:ice skate",
      "🥌:curling", "🎿:ski", "🏂:snowboard",
      "🏋️:weight lift", "🤼:wrestling", "🤸:cartwheel",
      "⛹️:basketball player", "🤺:fencing", "🤾:handball",
      "🏌️:golf player", "🏇:horse racing", "🧘:yoga",
      "🏄:surf", "🏊:swim", "🤽:water polo",
      "🚣:row", "🧗:climb", "🚵:mountain bike",
      "🚴:bike cycle", "🏆:trophy", "🥇:gold medal",
      "🥈:silver medal", "🥉:bronze medal", "🏅:medal",
      "🎖:military medal", "🎗:ribbon", "🎫:ticket",
      "🎟:admission", "🎪:circus", "🤹:juggle",
      "🎭:theater", "🩰:ballet", "🎨:art palette",
      "🎬:clapper movie", "🎤:microphone", "🎧:headphones",
      "🎼:music score", "🎹:piano", "🥁:drum",
      "🎷:sax", "🎺:trumpet", "🎸:guitar",
      "🎻:violin", "🎲:dice", "🎯:target darts",
      "🎳:bowling", "🎮:game controller", "🎰:slot machine",
      "🧩:puzzle",
    ],
  },
  {
    id: "travel",
    label: "Travel",
    emojis: [
      "🚗:car", "🚕:taxi", "🚙:suv",
      "🚌:bus", "🚎:trolley", "🏎:race car",
      "🚓:police", "🚑:ambulance", "🚒:fire truck",
      "🚐:van", "🛻:pickup", "🚚:truck",
      "🚛:lorry", "🚜:tractor", "🛴:scooter",
      "🚲:bicycle", "🛵:motor scooter", "🏍:motorcycle",
      "🚨:siren", "🚔:police car", "🚘:car",
      "🚖:taxi", "🚡:cable car", "🚠:cableway",
      "🚟:suspension rail", "🚃:railway car", "🚋:tram",
      "🚄:train", "🚅:bullet train", "🚈:light rail",
      "🚂:steam train", "🚆:train", "🚇:metro",
      "🚊:tram", "🚉:station", "✈️:airplane flight",
      "🛫:takeoff", "🛬:landing", "🛩:small plane",
      "💺:seat", "🛰:satellite", "🚀:rocket launch",
      "🛸:ufo", "🚁:helicopter", "🛶:canoe",
      "⛵:sailboat", "🚤:speedboat", "🛳:ship",
      "⛴:ferry", "🚢:ship", "⚓:anchor",
      "⛽:fuel", "🚧:construction", "🚦:traffic light",
      "🚥:traffic light", "🚏:bus stop", "🗺:map",
      "🗿:moai", "🗽:statue liberty", "🗼:tokyo tower",
      "🏰:castle", "🏯:castle", "🏟:stadium",
      "🎡:ferris wheel", "🎢:roller coaster", "🎠:carousel",
      "⛲:fountain", "⛱:beach umbrella", "🏖:beach",
      "🏝:island", "🏜:desert", "🌋:volcano",
      "⛰:mountain", "🏔:snow mountain", "🗻:fuji",
      "🏕:camping", "⛺:tent", "🏠:house",
      "🏡:house garden", "🏘:houses", "🏭:factory",
      "🏢:office", "🏥:hospital", "🏦:bank",
      "🏨:hotel", "🏪:store", "🏫:school",
      "🏛:classical building", "⛪:church", "🕌:mosque",
      "🕍:synagogue", "⛩:shrine", "🌅:sunrise",
      "🌄:sunrise mountains", "🌠:shooting star", "🎇:sparkler",
      "🎆:fireworks", "🌇:sunset", "🌆:city dusk",
      "🏙:city", "🌃:night", "🌌:milky way",
      "🌉:bridge", "🌁:foggy",
    ],
  },
  {
    id: "objects",
    label: "Objects",
    emojis: [
      "⌚:watch", "📱:phone mobile", "💻:laptop",
      "⌨:keyboard", "🖥:desktop", "🖨:printer",
      "🖱:mouse computer", "🕹:joystick", "💽:disk",
      "💾:floppy save", "💿:cd", "📀:dvd",
      "📷:camera", "📸:camera flash", "📹:video camera",
      "🎥:movie camera", "📞:phone receiver", "☎:telephone",
      "📟:pager", "📠:fax", "📺:tv",
      "📻:radio", "🎙:microphone studio", "⏰:alarm clock",
      "🕰:clock", "⌛:hourglass", "⏳:hourglass time",
      "📡:satellite antenna", "🔋:battery", "🔌:plug",
      "💡:bulb idea", "🔦:flashlight", "🕯:candle",
      "🧯:extinguisher", "💰:money bag", "💳:credit card",
      "💎:gem diamond", "⚖:scale", "🔧:wrench",
      "🔨:hammer", "🛠:tools", "⛏:pick",
      "🔩:bolt", "⚙:gear settings", "🧱:brick",
      "⛓:chains", "🧲:magnet", "💣:bomb",
      "🔪:knife", "🗡:dagger", "🛡:shield",
      "🚬:cigarette", "⚰:coffin", "🏺:amphora",
      "🔮:crystal ball", "🧿:nazar", "🔭:telescope",
      "🔬:microscope", "🩹:bandage", "🩺:stethoscope",
      "💊:pill", "💉:syringe", "🧬:dna",
      "🦠:microbe", "🧪:test tube", "🌡:thermometer",
      "🧹:broom", "🧺:basket", "🧻:toilet paper",
      "🚽:toilet", "🚿:shower", "🛁:bathtub",
      "🧼:soap", "🪥:toothbrush", "🪒:razor",
      "🧽:sponge", "🔑:key", "🚪:door",
      "🪑:chair", "🛋:couch", "🛏:bed",
      "🧸:teddy", "🖼:picture", "🛒:cart",
      "🎁:gift", "🎈:balloon", "🎏:carp streamer",
      "🎀:ribbon", "📦:box", "📫:mailbox",
      "✏️:pencil", "✒️:pen", "🖋:pen",
      "🖊:pen", "🖌:brush", "📝:memo note",
      "💼:briefcase", "📁:folder", "📂:folder open",
      "📅:calendar", "📆:calendar", "📇:card index",
      "📈:chart up", "📉:chart down", "📊:bar chart",
      "📋:clipboard", "📌:pushpin", "📍:pin",
      "📎:paperclip", "✂️:scissors", "🗑:trash",
      "🔒:lock", "🔓:unlock", "🔐:lock key",
      "🔖:bookmark", "🏷:label",
    ],
  },
  {
    id: "symbols",
    label: "Symbols",
    emojis: [
      "❤️:heart love red", "🧡:orange heart", "💛:yellow heart",
      "💚:green heart", "💙:blue heart", "💜:purple heart",
      "🖤:black heart", "🤍:white heart", "🤎:brown heart",
      "💔:broken heart", "❣️:heart exclamation", "💕:two hearts",
      "💞:revolving hearts", "💓:beating heart", "💗:growing heart",
      "💖:sparkling heart", "💘:cupid", "💝:gift heart",
      "💟:heart decoration", "☮️:peace", "✝️:cross",
      "☪️:star crescent", "🕉:om", "☸️:dharma",
      "✡️:star david", "🔯:star", "🕎:menorah",
      "☯️:yin yang", "🛐:worship", "⛎:ophiuchus",
      "♈:aries", "♉:taurus", "♊:gemini",
      "♋:cancer", "♌:leo", "♍:virgo",
      "♎:libra", "♏:scorpio", "♐:sagittarius",
      "♑:capricorn", "♒:aquarius", "♓:pisces",
      "♨️:hot springs", "🈶:charge", "🈚:free of charge",
      "🈸:application", "🈺:open", "✴️:star",
      "🆚:versus", "💮:flower", "🉐:bargain",
      "㊙️:secret", "㊗️:congratulations", "🈴:passing",
      "🈵:full", "🈹:discount", "🈲:prohibited",
      "🆎:ab", "🆑:cl", "🅾️:o",
      "🆘:sos", "❌:cross mark no", "⭕:circle",
      "🛑:stop", "⛔:no entry", "📛:name badge",
      "🚫:prohibited", "💯:hundred perfect", "💢:anger",
      "🚷:no pedestrians", "🚯:no littering", "🚳:no bicycles",
      "🚱:no water", "🔞:no under 18", "📵:no phones",
      "🚭:no smoking", "❗:exclamation", "❕:exclamation",
      "❓:question", "❔:question", "‼️:double exclamation",
      "⁉️:exclamation question", "🔅:dim", "🔆:bright",
      "⚠️:warning", "🚸:children crossing", "🔱:trident",
      "⚜️:fleur de lis", "🔰:beginner", "♻️:recycle",
      "✅:check done yes", "💹:chart yen", "❇️:sparkle",
      "✳️:asterisk", "❎:negative", "🌐:globe web",
      "💠:diamond", "Ⓜ️:metro", "🌀:cyclone",
      "💤:zzz sleep", "🏧:atm", "🚾:wc",
      "♿:wheelchair", "🅿️:parking", "🈳:vacancy",
      "🚹:men", "🚺:women", "🚼:baby",
      "🚻:restroom", "🚮:litter", "🎦:cinema",
      "📶:signal", "ℹ️:info", "🔤:letters",
      "🆖:ng", "🆗:ok", "🆙:up",
      "🆒:cool", "🆕:new", "🆓:free",
      "🔟:ten", "🔢:numbers", "#️⃣:hash",
      "*️⃣:asterisk", "▶️:play", "⏸:pause",
      "⏹:stop", "⏺:record", "⏭:next",
      "⏮:previous", "⏩:fast forward", "⏪:rewind",
      "🔼:up", "🔽:down", "➡️:right",
      "⬅️:left", "⬆️:up", "⬇️:down",
      "↗️:up right", "↘️:down right", "↙️:down left",
      "↖️:up left", "↕️:up down", "↔️:left right",
      "↩️:return", "↪️:forward", "🔄:refresh",
      "🔃:refresh", "🎵:music note", "🎶:notes music",
      "➕:plus add", "➖:minus", "➗:divide",
      "✖️:multiply", "♾️:infinity", "💲:dollar",
      "💱:exchange", "™️:trademark", "©️:copyright",
      "®️:registered", "〰️:wavy", "➰:loop",
      "➿:double loop", "🔚:end", "🔙:back",
      "🔛:on", "🔝:top", "🔜:soon",
      "✔️:check", "☑️:checkbox", "🔘:radio button",
      "🔴:red circle", "🟠:orange circle", "🟡:yellow circle",
      "🟢:green circle", "🔵:blue circle", "🟣:purple circle",
      "⚫:black circle", "⚪:white circle", "🟤:brown circle",
      "🔺:up triangle", "🔻:down triangle", "🔸:small diamond",
      "🔹:small diamond", "🔶:large diamond", "🔷:large diamond",
      "🔳:white square", "🔲:black square", "🟥:red square",
      "🟧:orange square", "🟨:yellow square", "🟩:green square",
      "🟦:blue square", "🟪:purple square", "⬛:black square",
      "⬜:white square", "🟫:brown square", "🔈:speaker",
      "🔇:mute", "🔉:speaker", "🔊:speaker loud",
      "🔔:bell notification", "🔕:bell off mute", "📣:megaphone",
      "📢:loudspeaker", "💬:speech bubble", "💭:thought",
      "🗯:angry bubble", "♠️:spade", "♣️:club",
      "♥️:heart suit", "♦️:diamond suit", "🃏:joker",
    ],
  },
];

function closeMenu() {
  els.ctxMenu.classList.add("is-hidden");
  els.ctxMenu.replaceChildren();
  els.ctxMenu.style.left = "";
  els.ctxMenu.style.top = "";
}

function showMenu(x, y, items, options = {}) {
  const menu = els.ctxMenu;
  state.memberMenuSeq += 1;
  menu.replaceChildren();
  if (!items.length) return state.memberMenuSeq;

  if (options.message) {
    const message = options.message;
    const strip = document.createElement("div");
    strip.className = "ctx__reacts";

    for (const emoji of QUICK_REACTS) {
      const picked = (message.reactions ?? []).find((r) => r.emoji === emoji);
      const react = document.createElement("button");
      react.type = "button";
      react.className = `ctx__react${picked?.mine ? " is-mine" : ""}`;
      react.textContent = emoji;
      react.title = picked?.mine ? "Remove your reaction" : `React with ${emoji}`;
      react.addEventListener("click", (event) => {
        event.stopPropagation();
        closeMenu();
        (options.onReact || toggleReaction)(message, emoji);
      });
      strip.append(react);
    }

    const more = document.createElement("button");
    more.type = "button";
    more.className = "ctx__react ctx__react--more";
    more.textContent = "+";
    more.title = "More reactions";
    more.setAttribute("aria-label", "More reactions");
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      closeMenu();
      openReactionPicker(message, options.onReact || toggleReaction);
    });
    strip.append(more);

    menu.append(strip);
  }

  for (const item of items) {
    if (!item) continue;
    const el = document.createElement("button");
    el.type = "button";
    el.className = `ctx__item${item.danger ? " ctx__item--danger" : ""}`;
    el.disabled = Boolean(item.disabled);
    if (item.title) el.title = item.title;

    const icon = document.createElement("span");
    icon.className = "ctx__icon";
    icon.textContent = item.icon ?? "";
    const label = document.createElement("span");
    label.textContent = item.label;

    el.append(icon, label);
    el.setAttribute("role", "menuitem");
    el.addEventListener("click", (event) => {
      if (item.disabled) return;
      event.stopPropagation();
      closeMenu();
      item.onClick();
    });
    menu.append(el);
  }

  menu.setAttribute("aria-label", options.label || "Actions");
  menu.classList.remove("is-hidden");
  menu.style.left = "0px";
  menu.style.top = "0px";

  const margin = 8;
  const rect = menu.getBoundingClientRect();
  const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
  const left = Math.min(Math.max(margin, x - rect.width / 2), maxLeft);
  const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
  const top = Math.min(Math.max(margin, y + 8), maxTop);

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  return state.memberMenuSeq;
}

/* Full palette opened by the "+" in the reaction strip. Picking an emoji
 * closes the picker and applies the reaction through the same toggle the
 * reaction chips use, so counts and removal stay consistent. */
function closeReactionPicker() {
  const host = els.reactionPicker;
  if (!host) return;
  host.classList.add("is-hidden");
  host.replaceChildren();
  host.onclick = null;
}

function openReactionPicker(message, onReact) {
  const host = els.reactionPicker;
  if (!host) return;

  host.replaceChildren();
  host.classList.remove("is-hidden");

  const panel = document.createElement("div");
  panel.className = "reaction-picker__panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Pick a reaction");

  const head = document.createElement("div");
  head.className = "reaction-picker__head";
  const title = document.createElement("strong");
  title.textContent = "Add a reaction";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "reaction-picker__close";
  close.textContent = "✕";
  close.title = "Close";
  close.setAttribute("aria-label", "Close reaction picker");
  close.addEventListener("click", closeReactionPicker);
  head.append(title, close);

  const search = document.createElement("input");
  search.className = "input input--small reaction-picker__search";
  search.type = "search";
  search.placeholder = "Search emojis…";
  search.autocomplete = "off";

  const cats = document.createElement("div");
  cats.className = "reaction-picker__cats";

  const grid = document.createElement("div");
  grid.className = "reaction-picker__grid";

  let active = EMOJI_CATEGORIES[0].id;

  const draw = () => {
    const query = search.value.trim().toLowerCase();
    grid.replaceChildren();

    let entries;
    if (query) {
      entries = EMOJI_CATEGORIES.flatMap((category) => category.emojis).filter((entry) => {
        const split = entry.indexOf(":");
        const emoji = split === -1 ? entry : entry.slice(0, split);
        const keywords = split === -1 ? "" : entry.slice(split + 1);
        return emoji === query || keywords.includes(query);
      });
    } else {
      entries = EMOJI_CATEGORIES.find((category) => category.id === active)?.emojis ?? [];
    }

    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "reaction-picker__empty";
      empty.textContent = "No emoji matches that search.";
      grid.append(empty);
      return;
    }

    for (const entry of entries) {
      const split = entry.indexOf(":");
      const emoji = split === -1 ? entry : entry.slice(0, split);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "reaction-picker__emoji";
      button.textContent = emoji;
      button.title = `React with ${emoji}`;
      button.addEventListener("click", () => {
        closeReactionPicker();
        onReact(message, emoji);
      });
      grid.append(button);
    }
  };

  for (const category of EMOJI_CATEGORIES) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `reaction-picker__cat${category.id === active ? " is-active" : ""}`;
    chip.textContent = category.label;
    chip.addEventListener("click", () => {
      active = category.id;
      search.value = "";
      for (const other of cats.children) other.classList.toggle("is-active", other === chip);
      draw();
      search.focus();
    });
    cats.append(chip);
  }

  search.addEventListener("input", draw);
  panel.append(head, search, cats, grid);
  host.append(panel);
  host.onclick = (event) => {
    if (event.target === host) closeReactionPicker();
  };
  draw();
  search.focus();
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && els.reactionPicker && !els.reactionPicker.classList.contains("is-hidden")) {
    event.stopPropagation();
    closeReactionPicker();
  }
});

/** Right click on a mouse, or a held finger on a phone, opens the menu. */
function attachLongPress(el, handler) {
  let timer = null;
  let fired = false;
  let startX = 0;
  let startY = 0;

  const cancel = () => {
    clearTimeout(timer);
    timer = null;
  };

  el.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length !== 1) return;
      fired = false;
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        fired = true;
        if (navigator.vibrate) navigator.vibrate(12);
        handler(startX, startY);
      }, 450);
    },
    { passive: true },
  );

  el.addEventListener(
    "touchmove",
    (event) => {
      const touch = event.touches[0];
      if (!touch) return;
      if (Math.abs(touch.clientX - startX) > 10 || Math.abs(touch.clientY - startY) > 10) {
        cancel();
      }
    },
    { passive: true },
  );

  el.addEventListener("touchend", (event) => {
    cancel();
    if (fired) {
      // The menu is already open; don't also follow a link under the finger.
      event.preventDefault();
      fired = false;
    }
  });

  el.addEventListener("touchcancel", cancel);
}

function openMessageMenu(message, x, y) {
  if (!state.user) return;

  const mine = message.user_id === state.user.id;
  const mod = state.user.role === "owner" || state.user.role === "admin";
  const fresh = Date.now() - message.created_at < DELETE_WINDOW_MS;
  const inTemp = Boolean(state.activeTempConv);

  const items = [
    { icon: "↩", label: "Reply", onClick: () => startReply(message) },
    {
      icon: "⧉",
      label: "Copy text",
      onClick: () => copyText(message.poll?.question || message.body || message.media?.[0]?.name || "", "message"),
    },
    {
      icon: "🔖",
      label: "Save message",
      onClick: () =>
        saveMessageFromUi({
          sourceKind: inTemp ? "temp" : "space",
          spaceSlug: state.slug,
          tempConversationId: inTemp ? state.activeTempConv?.id : null,
          messageId: message.id,
        }),
    },
    {
      icon: "⏰",
      label: "Remind me",
      onClick: () =>
        openCreateReminderDialog({
          sourceKind: inTemp ? "temp" : "space",
          spaceSlug: state.slug,
          tempConversationId: inTemp ? state.activeTempConv?.id : null,
          messageId: message.id,
          preview: message.poll?.question || message.body || message.media?.[0]?.name || "Attachment",
        }),
    },
  ];

  if (!inTemp && mod) {
    items.push({
      icon: "📌",
      label: message.pinned_at ? "Unpin message" : "Pin message",
      onClick: () => togglePin(message),
    });
  }

  if (mine && !message.poll_id) {
    items.push({
      icon: "✎",
      label: "Edit",
      onClick: () => {
        state.editingId = message.id;
        renderThread();
      },
    });
  }

  if (mine || mod) {
    items.push({
      icon: "🗑",
      label: !mine && mod ? "Delete for everyone" : "Delete",
      danger: true,
      disabled: mine && !mod && !fresh,
      title:
        mine && !mod && !fresh
          ? "Messages can only be deleted within 24 hours of sending."
          : "Remove this message for everyone",
      onClick: () => deleteMessage(message, !mine && mod),
    });
  }

  showMenu(x, y, items, { message });
}

function memberMenuItems(member, profile) {
  const me = state.user;
  const isOwner = me.role === "owner";
  const isAdmin = me.role === "admin";
  const items = [{ icon: "👤", label: "View profile", onClick: () => openProfile(member.accountId) }];

  if (member.accountId) {
    items.push({ icon: "✉", label: "Send message", onClick: () => openDm(member.accountId) });

    if (profile?.friendStatus === "friends") {
      items.push({
        icon: "🔔",
        label: "Friend notifications",
        onClick: () =>
          openNotificationDialog("friend", {
            id: member.accountId,
            name: member.name || member.username || "Friend",
          }),
      });
      items.push({
        icon: "−",
        label: "Remove friend",
        onClick: async () => {
          try {
            await api(`/friends/${encodeURIComponent(member.accountId)}`, { method: "DELETE", space: "" });
            toast("Friend removed.");
            refreshFriends();
          } catch (error) { toast(error.message); }
        },
      });
    } else if (profile?.friendStatus === "outgoing") {
      items.push({ icon: "✓", label: "Friend request sent", disabled: true, onClick: () => undefined });
    } else if (profile?.friendStatus === "incoming") {
      items.push({
        icon: "✓",
        label: "Accept friend request",
        onClick: async () => {
          try {
            const data = await api("/friends", { space: "" });
            const request = (data.pending || []).find((item) => item.from?.id === member.accountId);
            if (!request) throw new Error("Request not found.");
            await api(`/friends/requests/${request.requestId}/accept`, { method: "POST", space: "" });
            toast("You're now friends.");
            refreshFriends();
          } catch (error) { toast(error.message); }
        },
      });
    } else if (profile) {
      items.push({
        icon: "+",
        label: "Add friend",
        onClick: async () => {
          try {
            await api("/friends/request", { method: "POST", body: { accountId: member.accountId }, space: "" });
            toast("Friend request sent.");
            refreshFriends();
          } catch (error) { toast(error.message); }
        },
      });
    }

    if (profile) {
      const blocked = profile.friendStatus === "blocked";
      items.push(
        blocked
          ? { icon: "✓", label: "Unblock user", onClick: () => unblockAccount(member.accountId, member.name) }
          : {
              icon: "⛔",
              label: "Block user",
              danger: true,
              title: "Block this user",
              onClick: () => blockAccount(member.accountId, member.name),
            },
      );
    }
  }

  if (isOwner && member.role !== "owner") {
    items.push({
      icon: "★",
      label: member.role === "admin" ? "Remove admin" : "Make admin",
      onClick: () => changeRole(member, member.role === "admin" ? "member" : "admin"),
    });
  }

  if ((isOwner || isAdmin) && member.role !== "owner" && !(member.role === "admin" && !isOwner)) {
    items.push({
      icon: "⛔",
      label: "Remove from space",
      danger: true,
      onClick: () => banMember(member),
    });
  }

  return items;
}

async function openMemberMenu(member, x, y) {
  const me = state.user;
  if (!me) return;
  if (member.id === me.id) {
    openProfile(member.accountId);
    return;
  }

  // The menu opens synchronously. The old version awaited a profile request
  // before showing anything, which could leave the click looking like it ran
  // the wrong action. Profile-dependent entries are added after the fetch only
  // while this exact menu is still open.
  const seq = showMenu(x, y, memberMenuItems(member, null));
  const cached = member.accountId ? state.profileCache.get(member.accountId) : null;
  if (cached) {
    showMenu(x, y, memberMenuItems(member, cached));
    return;
  }
  if (!member.accountId) return;

  try {
    const data = await api(`/users/${encodeURIComponent(member.accountId)}/profile`, { space: "" });
    const profile = data.profile;
    state.profileCache.set(member.accountId, profile);
    if (seq !== state.memberMenuSeq || els.ctxMenu.classList.contains("is-hidden")) return;
    showMenu(x, y, memberMenuItems(member, profile));
  } catch { /* keep the already-open basic menu */ }
}

function openFriendMenu(friend, x, y) {
  const name = friend.displayName || friend.username || "Friend";
  const isFriend = (state.friendData?.friends || []).some((item) => item.id === friend.id);
  const items = [
    { icon: "👤", label: "View profile", onClick: () => openProfile(friend.id) },
    { icon: "✉", label: "Send message", onClick: () => openDm(friend.id) },
  ];
  if (isFriend) {
    items.push({
      icon: "🔔",
      label: "Notifications",
      onClick: () => openNotificationDialog("friend", { id: friend.id, name }),
    });
    items.push({
      icon: "−",
      label: "Remove friend",
      danger: true,
      onClick: async () => {
        try {
          await api(`/friends/${encodeURIComponent(friend.id)}`, { method: "DELETE", space: "" });
          toast("Friend removed.");
          refreshFriends();
        } catch (error) { toast(error.message); }
      },
    });
  }
  showMenu(x, y, items);
}

function openDmConversationMenu(conversation, x, y) {
  const other = conversation?.other;
  if (!other?.id) return;
  const name = other.displayName || other.username || "Friend";
  const isFriend = (state.friendData?.friends || []).some((item) => item.id === other.id);
  const items = [
    { icon: "👤", label: "View profile", onClick: () => openProfile(other.id) },
    { icon: "💬", label: "Open conversation", onClick: () => openDm(other.id) },
    {
      icon: "🔔",
      label: "Notifications",
      onClick: () => openNotificationDialog("friend", { id: other.id, name }),
    },
  ];
  if (isFriend) {
    items.push({
      icon: "−",
      label: "Remove friend",
      danger: true,
      onClick: async () => {
        try {
          await api(`/friends/${encodeURIComponent(other.id)}`, { method: "DELETE", space: "" });
          toast("Friend removed.");
          refreshFriends();
          refreshDmConversations();
        } catch (error) { toast(error.message); }
      },
    });
  }
  showMenu(x, y, items, { label: `Actions for ${name}` });
}

async function blockAccount(accountId, name) {
  if (!accountId) return;
  if (!window.confirm(`Block ${name || "this user"}? They won't be able to message or add you.`)) return;
  try {
    await api("/blocks", { method: "POST", body: { accountId }, space: "" });
    if (els.profileCard.open) els.profileCard.close();
    toast("User blocked.");
    refreshFriends();
    refreshDmConversations();
  } catch (error) { toast(error.message); }
}

async function unblockAccount(accountId, name) {
  if (!accountId) return;
  if (!window.confirm(`Unblock ${name || "this user"}?`)) return;
  try {
    await api(`/blocks/${encodeURIComponent(accountId)}`, { method: "DELETE", space: "" });
    if (els.profileCard.open) els.profileCard.close();
    toast("User unblocked.");
    refreshFriends();
    refreshDmConversations();
  } catch (error) { toast(error.message); }
}

function openProfileMenu(profile, x, y) {
  if (!profile?.id) return;
  const name = profile.displayName || profile.username || "Cove user";
  const blocked = profile.friendStatus === "blocked";
  const items = blocked
    ? [{ icon: "✓", label: "Unblock user", onClick: () => unblockAccount(profile.id, name) }]
    : [{
        icon: "⛔",
        label: "Block user",
        danger: true,
        title: "Block this user",
        onClick: () => blockAccount(profile.id, name),
      }];
  showMenu(x, y, items, { label: `Actions for ${name}` });
}

/* Scoped context menus. The browser menu is suppressed only inside the
 * interactive Cove areas below; inputs and native controls keep it. */
els.messages?.addEventListener("contextmenu", (event) => {
  const target = event.target instanceof Element ? event.target.closest(".msg[data-id]") : null;
  if (!target || !els.messages.contains(target)) return;
  event.preventDefault();
  event.stopPropagation();
  const message = (state.messages || []).find((item) => String(item.id) === target.dataset.id);
  if (message) openMessageMenu(message, event.clientX, event.clientY);
});

els.dmMessages?.addEventListener("contextmenu", (event) => {
  const target = event.target instanceof Element ? event.target.closest(".dm-msg[data-message-id]") : null;
  if (!target || !els.dmMessages.contains(target)) return;
  event.preventDefault();
  event.stopPropagation();
  const id = target.dataset.messageId;
  const message = [...(state.dm.messages || []), ...(state.dm.pending || [])]
    .find((item) => String(item.id) === id && !item._pending);
  if (message) openDmMessageMenu(message, event.clientX, event.clientY);
});

els.dmList?.addEventListener("contextmenu", (event) => {
  const target = event.target instanceof Element ? event.target.closest(".sidebar__dm[data-conversation-id]") : null;
  if (!target || !els.dmList.contains(target)) return;
  event.preventDefault();
  event.stopPropagation();
  const conversation = (state.dmConversations || [])
    .find((item) => String(item.id) === target.dataset.conversationId);
  if (conversation) openDmConversationMenu(conversation, event.clientX, event.clientY);
});

/* The open DM's header and blank thread area are also part of the
 * conversation. Composer fields and native controls keep the browser menu. */
els.dmView?.addEventListener("contextmenu", (event) => {
  const element = event.target instanceof Element ? event.target : null;
  if (!element || !state.dm.other) return;
  const messageRow = element.closest(".dm-msg[data-message-id]");
  if (messageRow) return;
  if (element.closest("input, textarea, select, option, [contenteditable='true'], video, audio, a, button")) return;
  event.preventDefault();
  event.stopPropagation();
  openDmConversationMenu({ other: state.dm.other }, event.clientX, event.clientY);
});

els.memberList?.addEventListener("contextmenu", (event) => {
  const target = event.target instanceof Element ? event.target.closest(".person[data-member-menu]") : null;
  if (!target || !els.memberList.contains(target)) return;
  event.preventDefault();
  event.stopPropagation();
  const member = (state.members || []).find((item) => String(item.id) === target.dataset.memberId);
  if (member) openMemberMenu(member, event.clientX, event.clientY);
});

function openSpaceMenu(space, x, y) {
  if (!space) return;
  const owner = space.role === "owner";
  const moderator = owner || space.role === "admin";
  const items = [
    {
      icon: "📌",
      label: space.pinned ? "Unpin space" : "Pin space",
      onClick: () => toggleSpacePin(space),
    },
    {
      icon: "🔔",
      label: "Notifications",
      onClick: () => openNotificationDialog("space", { id: space.id, name: space.name || space.id }),
    },
    {
      icon: "✎",
      label: "Change display name",
      onClick: () => openDisplayNameDialog(space),
    },
  ];
  if (moderator) {
    if (space.iconUrl) {
      items.push({
        icon: "🔍",
        label: "View space picture",
        onClick: () => openImage(space.iconUrl, `${space.name || "Space"} picture`),
      });
    }
    items.push({
      icon: "🖼",
      label: space.iconUrl ? "Change space picture" : "Add space picture",
      onClick: () => openSpacePictureDialog(space),
    });
    items.push({
      icon: "👤",
      label: space.allowGuest ? "Guest mode: On" : "Guest mode: Off",
      onClick: () => openGuestModeDialog(space),
    });
    items.push({
      icon: "👥",
      label: "Manage members",
      onClick: () => {
        closeMenu();
        if (space.id !== state.slug) {
          location.assign(`/s/${space.id}`);
          return;
        }
        els.app.classList.add("app--people");
      },
    });
    items.push({
      icon: "⛔",
      label: "View banned users",
      onClick: () => openBannedDialog(space),
    });
  }
  if (!owner) {
    items.push({
      icon: "↩",
      label: "Leave space",
      danger: true,
      onClick: () => leaveSpace(space),
    });
  } else {
    items.push({
      icon: "🗑",
      label: "Delete space",
      danger: true,
      onClick: () => deleteSpace(space),
    });
  }
  showMenu(x, y, items);
}

async function toggleSpacePin(space) {
  try {
    const data = await api(`/spaces/${encodeURIComponent(space.id)}/pin`, {
      method: "POST",
      body: { pinned: !space.pinned },
      space: "",
    });
    space.pinned = Boolean(data.pinned);
    state.spaces = [...(state.spaces || [])].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)),
    );
    renderSidebarSpaces();
    toast(data.pinned ? "Space pinned." : "Space unpinned.");
  } catch (error) { toast(error.message); }
}

async function toggleReaction(message, emoji) {
  try {
    const endpoint = state.activeTempConv
      ? `/temp-conversations/${state.activeTempConv.id}/messages/${message.id}/reactions`
      : `/messages/${message.id}/reactions`;
    const data = await api(endpoint, {
      method: "POST",
      body: { emoji },
    });
    message.reactions = data.reactions ?? [];
    renderThread();
  } catch (error) {
    if (error.status === 410 && state.activeTempConv) {
      handleTempConvExpired();
      return;
    }
    if (error.status === 401) handleLostAccess();
    else toast(error.message);
  }
}

async function togglePin(message) {
  try {
    const data = await api(`/messages/${message.id}/pin`, {
      method: "POST",
      body: { pinned: !message.pinned_at },
    });
    message.pinned_at = data.pinned_at;

    if (data.pinned_at) {
      if (!state.pinned.some((m) => m.id === message.id)) state.pinned.push(message);
      toast("Pinned to the top.");
    } else {
      state.pinned = state.pinned.filter((m) => m.id !== message.id);
      toast("Unpinned.");
    }

    renderPinned();
    renderThread();
  } catch (error) {
    if (error.status === 401) handleLostAccess();
    else toast(error.message);
  }
}

async function deleteMessage(message, byMod) {
  const question = byMod
    ? `Delete ${message.name}'s message for everyone?`
    : "Delete this message for everyone?";
  if (!window.confirm(question)) return;

  try {
    const endpoint = state.activeTempConv
      ? `/temp-conversations/${state.activeTempConv.id}/messages/${message.id}`
      : `/messages/${message.id}`;
    await api(endpoint, { method: "DELETE" });
    state.messages = state.messages.filter((m) => m.id !== message.id);
    state.pinned = state.pinned.filter((m) => m.id !== message.id);
    if (state.replyTo?.id === message.id) clearReply();
    renderPinned();
    renderThread();
    toast("Message deleted.");
  } catch (error) {
    if (error.status === 410 && state.activeTempConv) {
      handleTempConvExpired();
      return;
    }
    if (error.status === 401) handleLostAccess();
    else toast(error.message);
  }
}

async function changeRole(member, role) {
  try {
    await api(`/members/${member.id}/role`, { method: "POST", body: { role } });
    await refresh();
    toast(role === "admin" ? `${member.name} is now an admin.` : `${member.name} is a member now.`);
  } catch (error) {
    if (error.status === 401) handleLostAccess();
    else toast(error.message);
  }
}

async function banMember(member) {
  if (!window.confirm(`Remove ${member.name} from this space?`)) return;
  try {
    await api(`/members/${member.id}/ban`, { method: "POST", body: { banned: true } });
    await refresh();
    toast(`${member.name} was removed.`);
  } catch (error) {
    if (error.status === 401) handleLostAccess();
    else toast(error.message);
  }
}

function startReply(message) {
  const mine = state.user && message.user_id === state.user.id;
  state.replyTo = { id: message.id, name: mine ? "you" : message.name, body: message.body };
  els.replyName.textContent = mine ? "You" : message.name;
  els.replySnippet.textContent = message.body
    ? message.body.replace(/\s+/g, " ").slice(0, 90)
    : message.media?.[0]?.name || "attachment";
  els.replyBar.classList.remove("is-hidden");
  els.composerInput.focus();
}

function clearReply() {
  state.replyTo = null;
  els.replyBar.classList.add("is-hidden");
  els.replyName.textContent = "";
  els.replySnippet.textContent = "";
}

function scrollToMessage(id) {
  const row = els.messages.querySelector(`[data-id="${id}"]`);
  if (!row) {
    toast("That message isn't loaded here.");
    return;
  }
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.remove("msg--flash");
  void row.offsetWidth;
  row.classList.add("msg--flash");
  setTimeout(() => row.classList.remove("msg--flash"), 1200);
}

function reactionRow(message) {
  const list = message.reactions ?? [];
  if (!list.length) return null;

  const wrap = document.createElement("div");
  wrap.className = "reactions";

  for (const reaction of list) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `reaction${reaction.mine ? " is-mine" : ""}`;
    chip.title = "See who reacted";

    const emoji = document.createElement("span");
    emoji.textContent = reaction.emoji;
    const count = document.createElement("span");
    count.className = "reaction__count";
    count.textContent = String(reaction.count);

    chip.append(emoji, count);
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      if (state.activeTempConv) {
        toggleReaction(message, reaction.emoji);
        return;
      }
      openReactorPopover(
        chip,
        reaction.emoji,
        Boolean(reaction.mine),
        () => api(`/messages/${message.id}/reactions?emoji=${encodeURIComponent(reaction.emoji)}`),
        async () => { closeReactorPopover(); await toggleReaction(message, reaction.emoji); },
      );
    });
    wrap.append(chip);
  }

  return wrap;
}

let reactorPopover = null;

function closeReactorPopover() {
  if (!reactorPopover) return;
  clearInterval(reactorPopover.timer);
  document.removeEventListener("pointerdown", reactorPopoverOutside, true);
  document.removeEventListener("keydown", reactorPopoverEscape, true);
  reactorPopover.el.remove();
  reactorPopover = null;
}

function reactorPopoverOutside(event) {
  if (!reactorPopover) return;
  if (reactorPopover.el.contains(event.target) || reactorPopover.anchor.contains(event.target)) return;
  closeReactorPopover();
}

function reactorPopoverEscape(event) {
  if (event.key === "Escape") closeReactorPopover();
}

async function openReactorPopover(anchor, emoji, mine, load, onToggle) {
  if (reactorPopover && reactorPopover.anchor === anchor && reactorPopover.emoji === emoji) {
    closeReactorPopover();
    return;
  }
  closeReactorPopover();
  const el = document.createElement("div");
  el.className = "reactor-popover";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", `Who reacted with ${emoji}`);
  document.body.append(el);
  const rect = anchor.getBoundingClientRect();
  const width = 248;
  const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
  el.style.width = `${width}px`;
  el.style.left = `${left}px`;
  reactorPopover = { el, anchor, emoji, mine, load, onToggle, timer: 0 };
  const top = rect.bottom + 6;
  el.style.top = `${top}px`;
  document.addEventListener("pointerdown", reactorPopoverOutside, true);
  document.addEventListener("keydown", reactorPopoverEscape, true);
  await renderReactorPopover();
  const placed = reactorPopover;
  if (placed) {
    const height = el.offsetHeight;
    if (top + height > window.innerHeight - 8) {
      el.style.top = `${Math.max(8, rect.top - height - 6)}px`;
    }
    placed.timer = setInterval(() => renderReactorPopover(true), 12000);
  }
}

async function renderReactorPopover(silent = false) {
  const pop = reactorPopover;
  if (!pop) return;
  let data;
  try {
    data = await pop.load();
  } catch (error) {
    if (!silent && reactorPopover === pop) pop.el.replaceChildren(Object.assign(document.createElement("p"), { textContent: error.message }));
    return;
  }
  if (reactorPopover !== pop) return;
  const users = Array.isArray(data.users) ? data.users : [];
  const head = document.createElement("div");
  head.className = "reactor-popover__head";
  head.textContent = `${data.emoji || pop.emoji} ${data.count ?? users.length}`;
  const list = document.createElement("div");
  list.className = "reactor-popover__list";
  if (!users.length) {
    const empty = document.createElement("p");
    empty.className = "reactor-popover__empty";
    empty.textContent = "No reactions yet.";
    list.append(empty);
  }
  for (const user of users) {
    const row = document.createElement("div");
    row.className = "reactor-popover__row";
    const name = user.displayName || user.username || "Cove user";
    row.append(avatarEl(name, null, user.avatarUrl));
    const who = document.createElement("div");
    who.className = "reactor-popover__who";
    const strong = document.createElement("strong");
    strong.textContent = name;
    who.append(strong);
    if (user.username && user.username !== name) {
      const handle = document.createElement("span");
      handle.textContent = `@${user.username}`;
      who.append(handle);
    }
    row.append(who);
    list.append(row);
  }
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "reactor-popover__toggle";
  toggle.textContent = pop.mine ? "Remove your reaction" : `React with ${pop.emoji}`;
  toggle.addEventListener("click", () => pop.onToggle());
  pop.el.replaceChildren(head, list, toggle);
}

function renderPinned() {
  const pins = (state.pinned ?? []).slice(0, 3);
  els.pinnedBar.classList.toggle("is-hidden", pins.length === 0);
  els.pinnedBar.replaceChildren();

  for (const pin of pins) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "pinned__item";
    item.title = "Jump to the pinned message";

    const mark = document.createElement("span");
    mark.className = "pinned__mark";
    mark.textContent = "📌";
    const who = document.createElement("strong");
    who.textContent = pin.name;
    const text = document.createElement("span");
    text.className = "pinned__text";
    text.textContent = pin.body || pin.media?.[0]?.name || "attachment";

    item.append(mark, who, text);
    item.addEventListener("click", () => scrollToMessage(pin.id));
    els.pinnedBar.append(item);
  }
}

els.replyCancel.addEventListener("click", clearReply);

els.memberCount.addEventListener("click", (event) => {
  event.stopPropagation();
  els.app.classList.toggle("app--people");
});

els.peopleClose.addEventListener("click", () => els.app.classList.remove("app--people"));

els.notifClose?.addEventListener("click", () => els.notifDialog.close());
els.notifDone?.addEventListener("click", () => els.notifDialog.close());
els.notifBadge?.addEventListener("change", () => saveNotificationDialogPrefs());
els.notifSound?.addEventListener("change", () => saveNotificationDialogPrefs());
els.bannedClose?.addEventListener("click", () => els.bannedDialog.close());
els.displayNameClose?.addEventListener("click", () => els.displayNameDialog.close());
els.displayNameCancel?.addEventListener("click", () => els.displayNameDialog.close());
els.displayNameForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const target = state.displayNameTarget;
  const displayName = (els.displayNameInput.value || "").trim();
  if (!target || displayName.length < 2) {
    els.displayNameStatus.textContent = "Use at least 2 characters.";
    return;
  }
  els.displayNameSave.disabled = true;
  els.displayNameStatus.textContent = "Saving…";
  try {
    await api(`/spaces/${encodeURIComponent(target.id)}/display-name`, {
      method: "POST",
      body: { displayName },
      space: "",
    });
    const space = (state.spaces || []).find((item) => item.id === target.id);
    if (space) space.you = displayName;
    if (target.id === state.slug) {
      state.user = { ...state.user, name: displayName };
      const member = (state.members || []).find((item) => item.id === state.user.id);
      if (member) member.name = displayName;
      els.meName.textContent = displayName;
      renderMembers();
    }
    renderSpaces();
    renderSidebarSpaces();
    els.displayNameStatus.textContent = "Saved.";
    setTimeout(() => els.displayNameDialog.close(), 350);
  } catch (error) {
    els.displayNameStatus.textContent = error.message || "Couldn't save that name.";
  } finally {
    els.displayNameSave.disabled = false;
  }
});

document.addEventListener("click", (event) => {
  if (!els.ctxMenu.contains(event.target)) closeMenu();
});
window.addEventListener(
  "scroll",
  (event) => {
    if (event.target instanceof Node && els.ctxMenu.contains(event.target)) return;
    closeMenu();
  },
  true,
);
window.addEventListener("resize", closeMenu);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu();
});

function pollCard(message) {
  const poll = message.poll;
  if (!poll) return null;
  const expired = Boolean(poll.expiresAt && poll.expiresAt <= Date.now());
  const closed = Boolean(poll.closed || poll.closedAt || expired);

  const card = document.createElement("div");
  card.className = "poll-card";

  const head = document.createElement("div");
  head.className = "poll-card__head";
  const q = document.createElement("div");
  q.className = "poll-card__question";
  q.textContent = poll.question;
  const badge = document.createElement("span");
  badge.className = `poll-badge ${closed ? "poll-badge--closed" : "poll-badge--open"}`;
  badge.textContent = closed ? (expired && !poll.closedAt ? "Expired" : "Closed") : "Open";
  head.append(q, badge);
  card.append(head);

  const optsWrap = document.createElement("div");
  optsWrap.className = "poll-card__options";
  const totalVotes = Number(poll.totalVotes ?? 0);

  for (const opt of poll.options || []) {
    const votes = Number(opt.votes ?? 0);
    const pct = totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `poll-option${opt.voted ? " poll-option--voted" : ""}`;
    btn.disabled = closed;

    const fill = document.createElement("span");
    fill.className = "poll-option__fill";
    fill.style.width = `${pct}%`;

    const content = document.createElement("span");
    content.className = "poll-option__content";
    const label = document.createElement("span");
    label.className = "poll-option__label";
    label.textContent = `${opt.voted ? "✓ " : ""}${opt.label}`;
    const stats = document.createElement("span");
    stats.className = "poll-option__stats";
    stats.textContent = `${votes} (${pct}%)`;
    content.append(label, stats);

    btn.append(fill, content);
    btn.addEventListener("click", async () => {
      if (closed) return;
      try {
        const res = await api(`/polls/${poll.id}/vote`, {
          method: "POST",
          body: { toggleOptionId: opt.id },
        });
        if (res.poll) {
          message.poll = res.poll;
          renderThread();
        }
      } catch (error) {
        toast(error.message || "Couldn't submit your vote.");
        refresh().catch(() => undefined);
      }
    });
    optsWrap.append(btn);
  }
  card.append(optsWrap);

  const foot = document.createElement("div");
  foot.className = "poll-card__foot";
  const summary = document.createElement("span");
  const modeText = poll.multipleChoice ? "Multiple choice" : "Single choice";
  const voteWord = totalVotes === 1 ? "vote" : "votes";
  let expiryText = "";
  if (poll.expiresAt && !closed) {
    const mins = Math.max(1, Math.ceil((poll.expiresAt - Date.now()) / 60000));
    expiryText = mins >= 60 ? ` · Ends in ${Math.ceil(mins / 60)}h` : ` · Ends in ${mins}m`;
  }
  summary.textContent = `${totalVotes} ${voteWord} · ${modeText}${expiryText}`;
  foot.append(summary);

  const canClose =
    !closed &&
    state.user &&
    (poll.creatorAccountId === accountId() || state.user.role === "owner" || state.user.role === "admin");
  if (canClose) {
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn btn--ghost btn--small";
    closeBtn.textContent = "Close poll";
    closeBtn.addEventListener("click", async () => {
      try {
        const res = await api(`/polls/${poll.id}/close`, { method: "POST" });
        if (res.poll) {
          message.poll = res.poll;
          renderThread();
        }
        toast("Poll closed.");
      } catch (error) {
        toast(error.message || "Couldn't close poll.");
      }
    });
    foot.append(closeBtn);
  }
  card.append(foot);

  return card;
}

function messageRow(message, previous) {
  const mine = state.user && message.user_id === state.user.id;
  const row = document.createElement("div");
  row.className = "msg";
  row.dataset.id = String(message.id);
  if (mine) row.classList.add("msg--mine");

  const continuation =
    previous &&
    previous.user_id === message.user_id &&
    message.created_at - previous.created_at < 5 * 60 * 1000;
  if (continuation) row.classList.add("msg--cont");

  const avatar = avatarEl(message.name, message.color, message.avatarUrl);
  avatar.classList.add("msg__avatar");
  if (message.accountId) {
    avatar.classList.add("is-clickable");
    avatar.title = `View ${message.name}'s profile`;
    avatar.addEventListener("click", () => openProfile(message.accountId));
  }

  const content = document.createElement("div");
  content.className = "msg__content";

  if (!continuation) {
    const head = document.createElement("div");
    head.className = "msg__head";

    const name = document.createElement("span");
    name.className = "msg__name";
    name.textContent = mine ? "You" : message.name;
    name.style.color = message.color || "inherit";
    if (message.accountId) {
      name.classList.add("is-clickable");
      name.addEventListener("click", () => openProfile(message.accountId));
    }

    const time = document.createElement("span");
    time.className = "msg__time";
    time.textContent = timeLabel(message.created_at);

    head.append(name, time);

    if (message.edited_at) {
      const edited = document.createElement("span");
      edited.className = "msg__edited";
      edited.textContent = "edited";
      edited.title = `Edited ${new Date(message.edited_at).toLocaleString()}`;
      head.append(edited);
    }

    content.append(head);
  }

  if (state.editingId === message.id) {
    content.append(editBox(message));
  } else {
    if (message.reply) {
      const quote = document.createElement("button");
      quote.type = "button";
      quote.className = "msg__reply";
      quote.title = "Jump to the original message";

      const qname = document.createElement("strong");
      qname.textContent = message.reply.name;
      const qbody = document.createElement("span");
      qbody.textContent = message.reply.deleted
        ? "deleted message"
        : message.reply.body || "attachment";

      quote.append(qname, qbody);
      quote.addEventListener("click", () => scrollToMessage(message.reply.id));
      content.append(quote);
    }

    if (message.poll) {
      content.append(pollCard(message));
    } else if (message.body) {
      const body = document.createElement("div");
      body.className = "msg__body";
      linkifyInto(body, message.body);
      content.append(body);
    }
    if (message.media && message.media.length) content.append(mediaBlock(message.media));

    const reactions = reactionRow(message);
    if (reactions) content.append(reactions);
  }

  if (message._pending) {
    const status = document.createElement("div");
    status.className = "msg__status";
    if (message.pendingStatus === "failed") {
      status.classList.add("msg__status--failed");
      status.textContent = "Failed to send";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "msg__retry";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => retryMessage(message.tempId));
      status.append(retry);
    } else {
      status.textContent = "Sending…";
    }
    content.append(status);
  }

  row.append(avatar, content);

  if (state.editingId !== message.id) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "msg__more";
    more.textContent = "⋯";
    more.title = "Message actions";
    more.setAttribute("aria-label", "Message actions");
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      const rect = more.getBoundingClientRect();
      openMessageMenu(message, rect.left + rect.width / 2, rect.bottom + 4);
    });
    row.append(more);
  }

  attachLongPress(row, (x, y) => openMessageMenu(message, x, y));

  return row;
}

function renderThread(options = {}) {
  const el = els.messages;
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
  const nearBottom = distance < 160;
  const savedScroll = el.scrollTop;

  const fragment = document.createDocumentFragment();
  let previous = null;

  // Confirmed rows follow the server's monotonic id; optimistic rows always
  // sit after them until their own confirmation replaces them in place.
  const confirmed = [...state.messages].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
  const optimistic = [...(state.pendingMessages || [])].sort((a, b) => {
    const delta = (a.created_at || 0) - (b.created_at || 0);
    if (delta) return delta;
    return String(a.clientId || a.id).localeCompare(String(b.clientId || b.id));
  });
  const combined = [...confirmed, ...optimistic];

  for (const message of combined) {
    if (!previous || dayKey(previous.created_at) !== dayKey(message.created_at)) {
      const day = document.createElement("div");
      day.className = "day";
      day.textContent = dayLabel(message.created_at);
      fragment.append(day);
      previous = null;
    }
    fragment.append(messageRow(message, previous));
    previous = message;
  }

  if (!state.messages.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No messages yet. Say hello.";
    fragment.append(empty);
  }

  el.replaceChildren(fragment);
  if (options.scrollToBottom || nearBottom) {
    el.scrollTop = el.scrollHeight;
    if (options.scrollToBottom) {
      state.pinSpaceBottomUntil = Date.now() + 1500;
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
    }
    document.getElementById("space-new-msgs-btn")?.classList.add("is-hidden");
  } else {
    el.scrollTop = savedScroll;
  }
}

function renderMembers() {
  const sig = `${state.user?.id || ""}|${state.members
    .map((m) => `${m.id}:${m.name}:${m.role}:${m.color || ""}:${m.avatarUrl || ""}`)
    .join(",")}`;
  if (els.memberList?.dataset.sig === sig) return;
  if (els.memberList) els.memberList.dataset.sig = sig;

  els.memberCount.textContent = `${state.members.length} ${
    state.members.length === 1 ? "member" : "members"
  }`;

  els.memberList.replaceChildren();
  for (const member of state.members) {
    const li = document.createElement("li");
    li.className = "person";
    li.dataset.memberId = String(member.id);
    const mine = member.id === state.user?.id;

    const avatar = avatarEl(member.name, member.color, member.avatarUrl);
    avatar.classList.add("avatar--sm", "is-clickable");
    avatar.addEventListener("click", (event) => {
      event.stopPropagation();
      openProfile(member.accountId);
    });
    li.append(avatar);

    const name = document.createElement("span");
    name.className = "person__name is-clickable";
    name.textContent = mine ? `${member.name} (you)` : member.name;
    name.title = "View profile";
    name.addEventListener("click", (event) => {
      event.stopPropagation();
      openProfile(member.accountId);
    });
    li.append(name);

    if (member.role === "owner" || member.role === "admin") {
      const tag = document.createElement("span");
      tag.className = `person__tag${member.role === "admin" ? " person__tag--admin" : ""}`;
      tag.textContent = member.role;
      li.append(tag);
    }

    if (!mine) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "person__more";
      more.textContent = "⋯";
      more.title = "Member actions";
      more.setAttribute("aria-label", `Actions for ${member.name}`);
      more.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMemberMenu(member, event.clientX, event.clientY);
      });
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      li.append(more);
      li.dataset.memberMenu = "1";
      attachLongPress(li, (x, y) => openMemberMenu(member, x, y));
    }

    els.memberList.append(li);
  }
}

/* ------------------------------------------------------------------- data */

async function refresh() {
  const slug = state.slug;
  if (!slug || state.spaceAnchored) return;
  if (state.activeTempConv) {
    await refreshTempMessages();
    return;
  }
  const data = await api(`/feed?after=${state.lastId}&since=${state.since}`);
  if (state.slug !== slug || state.activeTempConv) return;
  applyFeed(data);
}

function applyFeed(data) {
  if (!data || state.activeTempConv) return;
  if (data.space?.id && data.space.id === state.slug
      && (data.space.iconUrl || null) !== (state.space?.iconUrl || null)) {
    updateSpaceIcon(data.space.id, data.space.iconUrl || null);
  }
  const initialLoad = !state.spaceLoadedOnce;
  let dirty = false;
  let structuralDirty = false;
  const seen = new Set(state.messages.map((m) => m.id));

  const prevIds = new Set((state.messages || []).map((m) => m.id));
  const newlyAppended = [];
  for (const message of data.messages ?? []) {
    if (seen.has(message.id)) continue;
    state.messages.push(message);
    seen.add(message.id);
    if (message.id > state.lastId) state.lastId = message.id;
    if (!initialLoad) notifySpaceMessage(message);
    dirty = true;
    newlyAppended.push(message);
  }
  state.spaceLoadedOnce = true;

  const changed = data.changed ?? [];
  for (const change of changed) {
    const index = state.messages.findIndex((m) => m.id === change.id);
    if (index === -1) continue;

    if (change.deleted) {
      state.messages.splice(index, 1);
      dirty = true;
      structuralDirty = true;
      continue;
    }

    const current = state.messages[index];
    const media = change.media ?? [];
    if (
      current.body !== (change.body ?? "") ||
      JSON.stringify(current.media) !== JSON.stringify(media) ||
      current.edited_at !== (change.edited_at ?? null)
    ) {
      state.messages[index] = {
        ...current,
        body: change.body ?? "",
        media,
        edited_at: change.edited_at ?? null,
      };
      dirty = true;
      structuralDirty = true;
    }
  }

  state.since = data.now ?? Date.now();
  state.members = Array.isArray(data.members) ? data.members : [];

  if (data.you) {
    state.user = { ...state.user, ...data.you };
    els.meRole.textContent = state.user.role;
    renderSpaceMenu();
  }

  const reactions = data.reactions ?? {};
  for (const message of state.messages) {
    const next = reactions[message.id] ?? [];
    if (JSON.stringify(message.reactions ?? []) !== JSON.stringify(next)) {
      message.reactions = next;
      dirty = true;
      structuralDirty = true;
    }
  }

  const polls = data.polls ?? {};
  for (const message of state.messages) {
    if (!message.poll_id) continue;
    const nextPoll = polls[String(message.poll_id)];
    if (nextPoll && JSON.stringify(message.poll ?? null) !== JSON.stringify(nextPoll)) {
      message.poll = nextPoll;
      dirty = true;
      structuralDirty = true;
    }
  }

  state.pinned = Array.isArray(data.pinned) ? data.pinned : [];
  if (Array.isArray(data.pulses)) {
    state.pulses = data.pulses;
    renderPulseBar();
    if (els.pulseDialog?.open) renderPulseDialogList();
  }
  const pinnedIds = new Set(state.pinned.map((m) => m.id));
  for (const message of state.messages) {
    const next = pinnedIds.has(message.id) ? message.pinned_at ?? 1 : null;
    if ((message.pinned_at ?? null) !== next) {
      message.pinned_at = next;
      dirty = true;
      structuralDirty = true;
    }
  }

  // Drop optimistic messages that the server has now delivered. A clientId is
  // exact, so the same message arriving over the stream and the POST response
  // can never be rendered twice.
  state.pendingMessages = (state.pendingMessages || []).filter((temp) => {
    if (temp.pendingStatus === "failed") return true;
    if ((state.messages || []).some((m) => m.clientId && m.clientId === temp.clientId)) return false;
    return !(state.messages || []).some(
      (m) =>
        m.user_id === temp.user_id &&
        m.body === temp.body &&
        Math.abs((m.created_at || 0) - (temp.created_at || 0)) < 15000,
    );
  });

  renderMembers();
  renderPinned();
  if (Array.isArray(data.tempConversations)) {
    const prevIds = (state.tempConvs || []).map((c) => c.id).join(",");
    const nextIds = data.tempConversations.map((c) => c.id).join(",");
    state.tempConvs = data.tempConversations;
    if (prevIds !== nextIds) renderTempConvUi();
  }
  if (dirty) {
    if (!structuralDirty && !initialLoad && newlyAppended.length > 0 && !(state.pendingMessages || []).length
        && prevIds.size > 0 && !els.messages.querySelector(".empty")) {
      appendSpaceMessagesFast(newlyAppended);
    } else {
      renderThread({ scrollToBottom: initialLoad });
    }
  } else if ((state.pendingMessages || []).length) {
    renderThread();
  }
  markCurrentSpaceRead();

  // Snapshot for instant re-entry to this space.
  state.spaceCache.set(state.slug, {
    messages: state.messages.slice(),
    members: state.members,
    pinned: state.pinned,
    at: Date.now(),
  });
  if (state.spaceCache.size > 20) {
    const oldest = [...state.spaceCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) state.spaceCache.delete(oldest[0]);
  }
}

function markCurrentSpaceRead() {
  if (!state.slug || document.visibilityState !== "visible") return;
  clearTimeout(state.spaceReadTimer);
  state.spaceReadTimer = setTimeout(async () => {
    const slug = state.slug;
    try {
      await api(`/spaces/${encodeURIComponent(slug)}/read`, {
        method: "POST",
        body: { lastId: state.lastId },
        space: "",
      });
      const space = (state.spaces || []).find((item) => item.id === slug);
      if (space) space.unread = 0;
      renderSidebarSpaces();
    } catch { /* a missed read marker only affects a badge */ }
  }, 350);
}

function startPolling() {
  stopPolling();
  stopStream();
  // The event stream is the primary path. This is a slow fallback for a
  // dropped stream, not a second realtime loop.
  state.pollTimer = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    refresh().catch((error) => {
      if (error.status === 401) handleLostAccess();
      else console.error("feed refresh failed", error);
    });
  }, 25000);
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

function stopStream() {
  if (state.streamRetryTimer) {
    clearTimeout(state.streamRetryTimer);
    state.streamRetryTimer = null;
  }
  if (state.streamController) {
    try { state.streamController.abort(); } catch {}
    state.streamController = null;
  }
  state.streamReader = null;
}

/* ------------------------------------------------ Supabase Broadcast transport */
/* D1 is authoritative. These events only wake the clients; every rendered
 * message is still shape-checked and deduplicated against the D1 record. */

function stopRealtime() {
  const rt = state.realtime;
  clearTimeout(rt.retry);
  rt.retry = null;
  clearInterval(rt.heartbeat);
  rt.heartbeat = null;
  if (rt.socket) {
    try { rt.socket.close(); } catch {}
    rt.socket = null;
  }
  rt.joined = false;
  rt.topic = null;
}

async function startRealtime() {
  const rt = state.realtime;
  if (!authState || rt.socket || rt.retry) return;
  try {
    const data = await api("/realtime/topic", { space: "" });
    if (!data.topic || !data.url || !data.key) return;
    rt.topic = data.topic;
    const socketUrl = `${String(data.url).replace(/^http/, "ws").replace(/\/+$/, "")}/realtime/v1/websocket?apikey=${encodeURIComponent(data.key)}&vsn=1.0.0`;
    const socket = new WebSocket(socketUrl);
    rt.socket = socket;
    socket.onopen = () => {
      rt.failures = 0;
      rt.ref += 1;
      const ref = String(rt.ref);
      socket.send(JSON.stringify({
        topic: rt.topic,
        event: "phx_join",
        payload: { config: { broadcast: { ack: true, self: true }, presence: { enabled: false } } },
        ref,
        join_ref: ref,
      }));
      rt.heartbeat = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) return;
        rt.ref += 1;
        socket.send(JSON.stringify({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(rt.ref) }));
      }, 20000);
    };
    socket.onmessage = (event) => {
      let frame;
      try { frame = JSON.parse(event.data); } catch { return; }
      if (frame.event === "phx_reply" && frame.payload?.status === "ok") {
        rt.joined = true;
        document.documentElement.dataset.realtime = "connected";
        return;
      }
      if (frame.event === "phx_error" || frame.event === "phx_close") {
        try { socket.close(); } catch {}
        return;
      }
      const eventName = frame.payload?.event;
      const allowedEvents = new Set([
        "new_message",
        "space_icon",
        "space_update",
        "temp_conv",
        "temp_conv_deleted",
        "temp_message",
        "typing",
        "pulse",
        "event_schedule",
        "saved",
        "read_sync",
      ]);
      if (frame.event !== "broadcast" || !allowedEvents.has(eventName)) return;
      applyRealtimeMessage(frame.payload.payload);
    };
    socket.onclose = () => {
      rt.joined = false;
      document.documentElement.dataset.realtime = "reconnecting";
      rt.socket = null;
      clearInterval(rt.heartbeat);
      rt.heartbeat = null;
      if (!authState) return;
      rt.failures = Math.min(rt.failures + 1, 4);
      rt.retry = setTimeout(() => {
        rt.retry = null;
        startRealtime();
      }, 350 * rt.failures);
    };
    socket.onerror = () => {
      try { socket.close(); } catch {}
    };
  } catch {
    rt.retry = setTimeout(() => {
      rt.retry = null;
      startRealtime();
    }, 3000);
  }
}

function applyRealtimeMessage(data) {
  if (!data) return;
  if (data.kind === "typing") {
    applyTypingDelta(data);
    return;
  }
  if (data.kind === "pulse") {
    if (data.space === state.slug) refreshPulses().catch(() => undefined);
    return;
  }
  if (data.kind === "event_schedule") {
    if (data.space === state.slug && els.eventsDialog?.open) refreshSpaceEvents().catch(() => undefined);
    return;
  }
  if (data.kind === "read_sync") {
    if (data.scope === "space") {
      const sp = (state.spaces || []).find((s) => s.id === data.space);
      if (sp) sp.unread = 0;
      renderSidebarSpaces();
    } else if (data.scope === "dm") {
      const conv = (state.dmConversations || []).find((c) => Number(c.id) === Number(data.conversationId));
      if (conv) conv.unread = 0;
      renderDmSidebar();
    }
    refreshCatchupBadge();
    return;
  }
  if (data.kind === "space_icon") {
    updateSpaceIcon(data.space, data.iconUrl || null);
    return;
  }
  if (data.kind === "space_update") {
    if (data.space === state.slug && !state.activeTempConv) {
      refresh().catch(() => undefined);
    }
    return;
  }
  if (data.kind === "temp_conv" || data.kind === "temp_conv_deleted") {
    if (data.space === state.slug) {
      loadTempConversations().catch(() => undefined);
      if (data.kind === "temp_conv_deleted" && state.activeTempConv?.id === data.id) {
        handleTempConvExpired("This Temporary Conversation was closed.");
      }
    }
    return;
  }
  if (data.kind === "temp_message") {
    if (data.space === state.slug && state.activeTempConv && Number(data.convId) === Number(state.activeTempConv.id)) {
      refreshTempMessages().catch(() => undefined);
    }
    return;
  }
  const message = data.message;
  if (!message && data.kind !== "dm_reaction" && data.kind !== "dm_delete") return;
  if (data.kind === "space") {
    if (data.space === state.slug && !state.activeTempConv) {
      const known = (state.messages || []).some(
        (item) => item.id === message.id || (item.clientId && item.clientId === message.clientId),
      );
      if (message.clientId) {
        state.pendingMessages = (state.pendingMessages || []).filter(
          (temp) => temp.clientId !== message.clientId,
        );
      }
      if (!known) {
        state.messages.push(message);
        state.messages.sort((a, b) => (a.id || 0) - (b.id || 0));
        renderThread();
        markCurrentSpaceRead();
        if (message.user_id !== state.user?.id) notifySpaceMessage(message);
      }
    } else if (message.user_id !== state.user?.id) {
      const space = (state.spaces || []).find((item) => item.id === data.space);
      if (space) {
        space.unread = (Number(space.unread) || 0) + 1;
        renderSidebarSpaces();
      } else {
        loadSidebarSpaces();
      }
      const key = `${data.space}:${message.id}`;
      if (!state.notifiedSpace.has(key) && spacePref(data.space).sound) {
        state.notifiedSpace.add(key);
        playNotificationSound();
      }
    }
    return;
  }
  if (data.kind === "dm_reaction") {
    if (data.conversationId !== state.dm.conversationId) return;
    /* Re-read so `mine` is computed for this account, not the reactor's. */
    loadDmInitial().catch(() => undefined);
    return;
  }
  if (data.kind === "dm_edit") {
    if (data.conversationId !== state.dm.conversationId) return;
    const applyUpdate = (list) => {
      const item = list?.find((entry) => String(entry.id) === String(data.messageId));
      if (!item) return false;
      item.body = data.body ?? "";
      item.editedAt = data.editedAt ?? Date.now();
      return true;
    };
    const hitActive = applyUpdate(state.dm.messages);
    const hitCached = applyUpdate(state.dm.cache.get(data.conversationId));
    if (hitActive) renderDmThread();
    if (hitActive || hitCached) scheduleDmListRefresh();
    return;
  }
  if (data.kind === "dm_delete") {
    if (data.conversationId !== state.dm.conversationId) return;
    state.dm.messages = state.dm.messages.filter((item) => String(item.id) !== String(data.messageId));
    state.dm.pending = state.dm.pending.filter((item) => String(item.id) !== String(data.messageId));
    state.dm.cache.set(data.conversationId, state.dm.messages);
    renderDmThread();
    scheduleDmListRefresh();
    return;
  }
  if (data.kind === "dm") {
    const isCurrent = data.conversationId === state.dm.conversationId;
    if (isCurrent) {
      mergeDmMessages([message]);
      renderDmThread();
      api(`/dms/${data.conversationId}/read`, { method: "POST", space: "" }).catch(() => undefined);
    } else if (!message.mine) {
      const existingConv = (state.dmConversations || []).find((item) => Number(item.id) === Number(data.conversationId));
      const sender = message.senderAccountId || existingConv?.other?.id;
      if (sender && friendPref(sender).sound) {
        notifyFriendMessage({ ...message, id: message.id }, data.conversationId, sender);
      }
    }
    const hadConv = (state.dmConversations || []).some((item) => Number(item.id) === Number(data.conversationId));
    upsertDmConversationActivity(data.conversationId, message, { incrementUnread: !isCurrent && !message.mine });
    if (!hadConv && !isCurrent && !message.mine) scheduleDmListRefresh();
  }
}

/** Console-only receive-side timing, useful when comparing sender and recipient. */
async function startStream() {
  if (!state.slug) return;
  stopStream();
  state.lastStreamEnd = null;
  const streamSlug = state.slug;
  const controller = new AbortController();
  state.streamController = controller;

  // Use a direct fetch so we can read the streamed body.
  (async () => {
    try {
      const token = state.guestToken || (await currentToken());
      const url = `/api/events?after=${encodeURIComponent(state.lastId)}&since=${encodeURIComponent(state.since)}&space=${encodeURIComponent(state.slug)}&device=${encodeURIComponent(coveDeviceId())}`;
      const res = await fetch(url, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
        credentials: "same-origin",
      });
      if (res.status === 401) {
        const fresh = await refreshSession();
        if (!fresh) {
          handleLostAccess();
          return;
        }
        throw new Error("stream auth refreshed");
      }
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      const reader = res.body.getReader();
      state.streamReader = reader;
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const evt = JSON.parse(line);
            if (evt.type === "feed" && state.slug === streamSlug) applyFeed(evt.data);
            else if (evt.type === "typing" && state.slug === streamSlug) {
              applyTypingSnapshot(evt.targetType || "space", evt.targetId || streamSlug, evt.typists || []);
            }
          } catch {}
        }
      }
      state.lastStreamEnd = state.slug;
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("event stream failed", error);
    } finally {
      if (!controller.signal.aborted) {
        /* A clean 25s chunk should reconnect immediately; a real network
         * failure backs off so a broken edge cannot turn into a hot loop. */
        const clean = state.lastStreamEnd === state.slug;
        state.streamFailures = clean ? 0 : Math.min((state.streamFailures || 0) + 1, 6);
        const delay = clean ? 50 : Math.min(800 * state.streamFailures, 5000);
        state.streamRetryTimer = setTimeout(() => startStream(), delay);
      }
    }
  })();
}

function handleLostAccess() {
  stopRealtime();
  stopPolling();
  stopStream();
  const wasGuest = Boolean(state.guestToken);
  if (wasGuest) {
    state.guestToken = "";
    state.guest = null;
    delete document.body.dataset.guest;
    document.getElementById("guest-leave-btn")?.classList.add("is-hidden");
    try { sessionStorage.removeItem("cove_guest_session"); } catch { /* ignore */ }
  }
  resetSpace();
  showAuth(
    "login",
    wasGuest
      ? "Your guest session ended. Join the space again to continue."
      : "You've been signed out. Log in again.",
  );
}

function resetSpace() {
  stopTempStream();
  clearInterval(state.tempTimerInterval);
  state.tempTimerInterval = null;
  state.activeTempConv = null;
  state.tempConvs = [];
  renderTempConvUi();
  for (const item of state.pending) {
    if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
  }
  state.user = null;
  state.members = [];
  state.messages = [];
  state.pending = [];
  state.editingId = null;
  state.replyTo = null;
  state.pinned = [];
  state.lastId = 0;
  state.since = 0;
  state.spaceLoadedOnce = false;
  clearTimeout(state.spaceReadTimer);
  clearReply();
  closeMenu();
  renderPinned();
  els.messages.replaceChildren();
  els.memberList.replaceChildren();
  els.composerInput.value = "";
  renderPending();
}

/* ---------------------------------------------------------------- screens */

function onlyScreen(target) {
  for (const el of [els.boot, els.auth, els.home, els.createScreen, els.gate, els.app]) {
    el.classList.add("is-hidden");
  }
  if (target) target.classList.remove("is-hidden");
}

const HOME_TITLE_FALLBACK = "Your own corner of the internet";

const AUTH_COPY = {
  login: {
    title: "Log in to Cove",
    sub: "One account, every device. No passwords to remember for your spaces — just your email and password here.",
    submit: "Log in",
    switch: "New here? Create an account",
  },
  signup: {
    title: "Create your Cove account",
    sub: "Every account gets its own unique ID. Confirm your email once and you're in.",
    submit: "Sign up",
    switch: "Already have an account? Log in",
  },
  forgot: {
    title: "Reset your password",
    sub: "Enter the email you signed up with and we'll send you a secure reset link.",
    submit: "Send reset link",
    switch: "Back to log in",
  },
};

function setAuthFields(mode) {
  const showPassword = mode !== "forgot";
  els.authPasswordField.classList.toggle("is-hidden", !showPassword);
  els.authConfirmField.classList.toggle("is-hidden", mode !== "signup");
  els.authUsernameField.classList.toggle("is-hidden", mode !== "signup");
  els.authRememberField.classList.toggle("is-hidden", mode !== "login");
  els.authForgot.classList.toggle("is-hidden", mode !== "login");
  els.authPassword.setAttribute("autocomplete", mode === "signup" ? "new-password" : "current-password");
}

function showAuth(mode = "login", message = "", next = "") {
  state.authMode = AUTH_COPY[mode] ? mode : "login";
  if (next) state.authNext = next;
  onlyScreen(els.auth);
  document.title = "Cove — log in";
  if (location.pathname !== "/") history.replaceState(null, "", "/");

  const copy = AUTH_COPY[state.authMode];
  els.authTitle.textContent = copy.title;
  [els.authEmail.parentElement, els.authPasswordField, els.authConfirmField, els.authUsernameField, els.authRememberField, els.authSubmit, els.authSwitch, els.authForgot].forEach((el) => el && el.classList.remove("is-hidden"));
  els.authVerify.classList.add("is-hidden");
  els.authSub.textContent = copy.sub;
  els.authLabel.textContent = copy.submit;
  els.authSwitch.textContent = copy.switch;
  setAuthFields(state.authMode);

  els.authError.hidden = !message;
  els.authError.textContent = message || "";
  els.authSubmit.disabled = false;
  els.authCancel?.classList.add("is-hidden");
  if (state.authMode !== "signup") els.authPasswordConfirm.value = "";
  els.authEmail.focus();
}

function showHome() {
  clearOutgoingTyping();
  state.space = null;
  state.slug = "";
  state.pulses = [];
  renderPulseBar();
  onlyScreen(els.home);
  startPresence();
  document.title = "Cove — your own private space";
  history.replaceState(null, "", "/");
  els.homeEmail.textContent = accountEmail();
  loadHomeRecall();
  checkUsernameSetup();
}

function showCreate() {
  onlyScreen(els.createScreen);
  els.createError.hidden = true;
  els.createForm.reset();
  els.createSubmit.disabled = false;
  els.createLabel.textContent = "Create space";
  els.spaceName.focus();
}

function showGate(message) {
  onlyScreen(els.gate);
  els.continueBtn.classList.add("is-hidden");
  els.gateOr.classList.add("is-hidden");

  if (message) {
    els.gateError.textContent = message;
    els.gateError.hidden = false;
  } else {
    els.gateError.hidden = true;
  }

  if (state.space) {
    els.gateTitle.textContent = `Join ${state.space.name}`;
    els.gateSub.textContent = `You're joining “${state.space.name}” as a new member. Pick a name nobody else there is using.`;
    els.code.value = state.space.id;
  } else {
    els.gateTitle.textContent = "Join a space";
    els.gateSub.textContent =
      "Enter the space ID someone shared with you, then pick a name that nobody else in the space is using.";
  }

  els.name.focus();
}

function renderSpaceMenu() {
  const canLeave = Boolean(state.user) && state.user.role !== "owner";
  els.leaveSpaceBtn.classList.toggle("is-hidden", !canLeave);
}

async function enterApp(user, space) {
  stopPolling();
  stopStream();
  stopTempStream();
  state.activeTempConv = null;
  state.tempConvs = [];
  renderTempConvUi();
  state.messages = [];
  state.pendingMessages = [];
  state.members = [];
  state.lastId = 0;
  state.since = 0;
  state.spaceLoadedOnce = false;
  state.replyTo = null;
  state.editingId = null;
  state.user = user;
  state.space = space;
  state.slug = space.id;
  const cachedSpace = state.spaceCache.get(space.id);
  if (cachedSpace && Date.now() - cachedSpace.at < 300000) {
    state.messages = cachedSpace.messages.slice();
    state.members = cachedSpace.members ?? [];
    state.pinned = cachedSpace.pinned ?? [];
  }
  writeStore(LAST_SPACE_KEY, space.id);
  if (!state.bootRestore || state.bootRestore.kind === "space") {
    rememberLocation("space", space.id, space.name);
  }
  const restore = state.bootRestore;
  state.bootRestore = null;

  onlyScreen(els.app);
  startPresence();

  els.spaceLabel.textContent = space.name;
  els.spaceLabel.title = `Space ID: ${space.id}`;
  setAvatarImage(els.meInitial, user.name, state.profile?.avatarUrl, user.color);
  els.meName.textContent = user.name;
  els.meRole.textContent = user.role;
  renderSpaceMenu();
  els.shareId.textContent = space.id;
  els.shareLink.value = `${location.origin}/s/${space.id}`;
  renderSpaceIcon();
  if (cachedSpace) {
    renderThread({ scrollToBottom: true });
    renderMembers();
    renderPinned();
  }

  document.title = `${space.name} — Cove`;
  if (location.pathname !== `/s/${space.id}`) {
    history.replaceState(null, "", `/s/${space.id}`);
  }

  restoreSpaceDraft();
  if (state.guestToken) {
    // Guests use the backend's guest endpoints only; account screens are not
    // available to them, and their one space is the one they joined.
    state.spaces = [{ id: space.id, name: space.name, role: "guest" }];
    state.spacesLoaded = true;
    document.body.dataset.guest = "1";
    document.getElementById("guest-leave-btn")?.classList.remove("is-hidden");
    renderSidebarSpaces();
    renderTypingBar();
  } else {
    delete document.body.dataset.guest;
    loadBootstrap();
    refreshRemindersList(false);
    renderSidebarSpaces();
    renderTypingBar();
    startRealtime();
  }
  if (restore && restore.spaceId === space.id) {
    if (restore.kind === "dm" && restore.id) {
      setTimeout(() => openDm(restore.id, restore.name), 150);
    } else if (restore.kind === "friends") {
      const openFriends = () => {
        if (!els.friendsDialog?.open) els.navFriends?.click();
      };
      setTimeout(openFriends, 250);
      setTimeout(openFriends, 1200);
    }
  }

  refresh()
    .then(() => {
      renderThread({ scrollToBottom: true });
      startPolling();
      startStream();
    })
    .catch((error) => {
      if (error.status === 401) handleLostAccess();
      else console.error("first feed load failed", error);
    });
}

/* ------------------------------------------------------------------- join */

function slugFromInput(raw) {
  const value = String(raw ?? "").trim();
  const match = value.match(/\/s\/([a-z0-9-]+)/i);
  if (match) return match[1].toLowerCase();
  return value.toLowerCase().replace(/[^a-z0-9-]/g, "");
}

els.goCreate.addEventListener("click", showCreate);
els.goJoin.addEventListener("click", () => {
  state.space = null;
  state.slug = "";
  els.gateForm.reset();
  showGate();
});
els.createBack.addEventListener("click", showHome);
els.joinBack.addEventListener("click", showHome);
els.homeLogout.addEventListener("click", () => doLogout());

/* ------------------------------------------------------------- accounts */

let authInFlight = false;
els.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (authInFlight) return;
  els.authError.hidden = true;

  const mode = state.authMode;
  const email = els.authEmail.value.trim();
  const password = els.authPassword.value;
  const confirm = els.authPasswordConfirm.value;

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    els.authError.textContent = "Enter a valid email address.";
    els.authError.hidden = false;
    return;
  }
  if (mode !== "forgot" && password.length < 6) {
    els.authError.textContent = "Your password needs at least 6 characters.";
    els.authError.hidden = false;
    return;
  }
  if (mode === "signup" && password !== confirm) {
    els.authError.textContent = "Those two passwords don't match.";
    els.authError.hidden = false;
    return;
  }

  authInFlight = true;
  els.authSubmit.disabled = true;
  els.authLabel.textContent =
    mode === "forgot" ? "Sending…" : mode === "signup" ? "Creating…" : "Logging in…";

  try {
    if (mode === "forgot") {
      await requestPasswordReset(email);
      showAuth("login", `Reset link sent to ${email}. Open it to set a new password.`);
      return;
    }

    if (mode === "signup") {
      const username = els.authUsername.value.trim();
      if (!username) {
        els.authError.textContent = "Choose a username.";
        els.authError.hidden = false;
        authInFlight = false;
        els.authSubmit.disabled = false;
        els.authLabel.textContent = AUTH_COPY.signup.submit;
        return;
      }
      const result = await signUpWithEmail(email, password);
      if (!result.signedIn) {
        try { localStorage.setItem("cove.pendingUsername", username); } catch {}
        showVerify(email);
        return;
      }
      try { await api("/me/profile", { method: "PATCH", body: { username }, space: "" }); } catch (e) { /* ignore */ }
    } else {
      await signInWithEmail(email, password, els.authRemember.checked);
      const pending = localStorage.getItem("cove.pendingUsername");
      if (pending) {
        try { await api("/me/profile", { method: "PATCH", body: { username: pending }, space: "" }); localStorage.removeItem("cove.pendingUsername"); } catch {}
      }
    }

    els.authForm.reset();
    els.authCancel?.classList.add("is-hidden");
    state.addingAccount = false;
    state.addReturnSession = null;
    const next = state.authNext;
    state.authNext = "";
    if (next) {
      location.assign(`/s/${next}`);
      return;
    }
    showHome();
  } catch (error) {
    els.authError.textContent = error.message;
    els.authError.hidden = false;
  } finally {
    authInFlight = false;
    els.authSubmit.disabled = false;
    els.authLabel.textContent = AUTH_COPY[state.authMode].submit;
  }
});

els.authSwitch.addEventListener("click", () => {
  showAuth(state.authMode === "signup" ? "login" : "signup");
});

els.authForgot.addEventListener("click", () => showAuth("forgot"));

async function doLogout(options = {}) {
  if (options.confirm !== false && !window.confirm("Sign out of this account on this device?")) return;
  const id = accountId();
  els.meMenu.classList.add("is-hidden");
  els.meBtn.setAttribute("aria-expanded", "false");
  els.settingsDialog?.close();
  stopPolling();
  stopStream();
  await signOut();
  forgetRemembered(id);
  resetSpace();
  state.profile = null;
  state.addingAccount = false;
  state.addReturnSession = null;
  renderAccountMenus();
  showAuth("login", "You've signed out.");
}

/* ------------------------------------------------------- account switching */

function accountTitle(entry) {
  return (
    entry?.profile?.displayName ||
    entry?.profile?.username ||
    entry?.session?.user?.email ||
    "Account"
  );
}

function accountHandle(entry) {
  const handle = entry?.profile?.username;
  if (handle) return `@${handle}`;
  return entry?.session?.user?.email || "";
}

function switchToAccount(id) {
  if (!id || id === accountId()) return;
  const entry = readAccounts().accounts[id];
  if (!entry?.session?.refresh_token) {
    toast("That saved account has no usable session. Sign in again.");
    return;
  }
  if (authState?.user?.id && authState.remember !== false) rememberSession(authState, state.profile);
  stopPolling();
  stopStream();
  writeAuth(entry.session);
  rememberSession(entry.session, entry.profile);
  /* A full load guarantees no data from the previous account stays in view. */
  location.assign("/");
}

async function removeSavedAccount(id) {
  const entry = readAccounts().accounts[id];
  if (!entry) return;
  if (!window.confirm(`Remove “${accountTitle(entry)}” from this device? You'll need to sign in again to use it.`)) {
    return;
  }
  if (id === accountId()) {
    await doLogout({ confirm: false });
    return;
  }
  forgetRemembered(id);
  renderAccountMenus();
  toast("Saved account removed.");
}

function beginAddAccount() {
  state.addReturnSession = authState;
  state.addReturnId = accountId();
  if (authState?.user?.id && authState.remember !== false) rememberSession(authState, state.profile);
  state.addingAccount = true;
  els.meMenu.classList.add("is-hidden");
  els.meBtn.setAttribute("aria-expanded", "false");
  els.settingsDialog?.close();
  showAuth("login");
  els.authTitle.textContent = "Add an account";
  els.authSub.textContent = "Sign in to another account. Your saved accounts stay signed in.";
  els.authCancel.classList.remove("is-hidden");
}

function renderAccountMenus() {
  const accounts = savedAccounts();
  for (const node of [els.meAccounts, els.settingsAccounts]) {
    if (!node) continue;
    node.replaceChildren();
    if (!accounts.length) {
      const empty = document.createElement("p");
      empty.className = "hint account-list__empty";
      empty.textContent = "No saved accounts on this device.";
      node.append(empty);
      continue;
    }
    for (const entry of accounts) {
      const id = entry.session.user.id;
      const active = id === accountId();
      const row = document.createElement("div");
      row.className = `account-row${active ? " account-row--active" : ""}`;

      const avatar = avatarEl(accountTitle(entry), "#8b7cff", entry.profile?.avatarUrl);
      avatar.classList.add("avatar--sm");

      const info = document.createElement("div");
      info.className = "account-row__info";
      const name = document.createElement("span");
      name.className = "account-row__name";
      name.textContent = accountTitle(entry);
      const meta = document.createElement("span");
      meta.className = "account-row__meta";
      meta.textContent = active ? "Current account" : accountHandle(entry);
      info.append(name, meta);

      const actions = document.createElement("div");
      actions.className = "account-row__actions";
      if (!active) {
        const swap = document.createElement("button");
        swap.type = "button";
        swap.className = "btn btn--ghost btn--small";
        swap.textContent = "Switch";
        swap.dataset.account = id;
        swap.dataset.action = "switch";
        actions.append(swap);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn--ghost btn--small btn--danger-ghost";
      remove.textContent = active ? "Sign out" : "Remove";
      remove.dataset.account = id;
      remove.dataset.action = "remove";
      actions.append(remove);

      row.append(avatar, info, actions);
      node.append(row);
    }
  }
}

function handleAccountButton(event) {
  const btn = event.target.closest("button[data-account]");
  if (!btn) return;
  event.preventDefault();
  event.stopPropagation();
  if (btn.dataset.action === "switch") switchToAccount(btn.dataset.account);
  else if (btn.dataset.action === "remove") removeSavedAccount(btn.dataset.account);
}

els.meAccounts?.addEventListener("click", handleAccountButton);
els.settingsAccounts?.addEventListener("click", handleAccountButton);

els.authCancel?.addEventListener("click", () => {
  state.addingAccount = false;
  els.authCancel.classList.add("is-hidden");
  const saved = state.addReturnId ? readAccounts().accounts[state.addReturnId] : null;
  if (saved?.session) {
    writeAuth(saved.session);
    showHome();
    return;
  }
  if (state.addReturnSession) {
    writeAuth(state.addReturnSession);
    showHome();
    return;
  }
  showAuth("login");
});

els.meAddAccount?.addEventListener("click", beginAddAccount);
els.settingsAddAccount?.addEventListener("click", beginAddAccount);

/* ---------------------------------------------------------------- create */

els.createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  els.createError.hidden = true;

  const spaceName = els.spaceName.value.trim();
  const name = els.createName.value.trim();
  if (spaceName.length < 2) {
    els.createError.textContent = "Give your space a name (2+ characters).";
    els.createError.hidden = false;
    return;
  }
  if (name.length < 2) {
    els.createError.textContent = "Add your name so people know who you are.";
    els.createError.hidden = false;
    return;
  }

  els.createSubmit.disabled = true;
  els.createLabel.textContent = "Creating…";

  try {
    const data = await api("/spaces", { method: "POST", body: { spaceName, name }, space: "" });
    els.createForm.reset();
    enterApp(data.user, data.space);
    toast(`Created “${data.space.name}”.`);
  } catch (error) {
    els.createError.textContent = error.message;
    els.createError.hidden = false;
  } finally {
    els.createSubmit.disabled = false;
    els.createLabel.textContent = "Create space";
  }
});

/* ------------------------------------------------------------------ join */

function legacyDeviceFor(slug) {
  if (!slug) return "";
  try {
    const raw = localStorage.getItem("cove.identities.v2");
    const map = raw ? JSON.parse(raw) : null;
    return map && typeof map === "object" ? String(map[slug] || "") : "";
  } catch {
    return "";
  }
}

els.gateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  els.gateError.hidden = true;

  const space = slugFromInput(els.code.value);
  const name = els.name.value.trim();
  if (!space) {
    els.gateError.textContent = "Enter the space ID someone shared with you.";
    els.gateError.hidden = false;
    return;
  }
  if (name.length < 2) {
    els.gateError.textContent = "Pick a name (2+ characters) that's yours in this space.";
    els.gateError.hidden = false;
    return;
  }

  els.joinSubmit.disabled = true;
  els.joinLabel.textContent = "Joining…";

  try {
    const data = await api("/join", {
      method: "POST",
      body: { space, name, device: legacyDeviceFor(space) },
      space: "",
    });
    els.gateForm.reset();
    enterApp(data.user, data.space);
    toast(data.claimed ? `Welcome back, ${data.user.name}.` : `Welcome to ${data.space.name}, ${data.user.name}.`);
  } catch (error) {
    els.gateError.textContent = error.message;
    els.gateError.hidden = false;
  } finally {
    els.joinSubmit.disabled = false;
    els.joinLabel.textContent = "Join space";
  }
});

/* -------------------------------------------------------------- attachments */

const GIF_MEDIA_FIELDS = ["provider", "providerId", "pageUrl", "mp4", "webp", "width", "height", "analytics"];

/**
 * Trim an attachment to the fields the server accepts, keeping a GIF's
 * provider provenance (and GIPHY's analytics handles) so history, Android and
 * attribution stay correct after the message is sent.
 */
function mediaForSend(item) {
  const media = {
    kind: item.kind,
    key: item.key,
    url: item.url,
    preview: item.preview,
    name: item.name,
    type: item.type,
    size: item.size,
  };
  if (item.kind !== "gif") return media;
  for (const field of GIF_MEDIA_FIELDS) {
    if (item[field] !== undefined && item[field] !== null) media[field] = item[field];
  }
  return media;
}

function renderPending() {
  els.pending.classList.toggle("is-hidden", state.pending.length === 0);
  els.pending.replaceChildren();

  for (const item of state.pending) {
    const box = document.createElement("div");
    box.className = "pending__item";

    if (item.kind === "image" || item.kind === "gif") {
      const img = document.createElement("img");
      img.src = item.thumb || item.preview || item.url;
      img.alt = item.name || "attachment";
      box.append(img);
    } else if (item.kind === "video") {
      const video = document.createElement("video");
      video.src = item.thumb || item.url;
      video.muted = true;
      box.append(video);
    } else {
      const label = document.createElement("div");
      label.className = "pending__file";
      label.textContent = item.name || "file";
      box.append(label);
    }

    if (item.uploading) {
      const bar = document.createElement("div");
      bar.className = "pending__progress";
      box.append(bar);
    } else if (item.failed) {
      box.classList.add("pending__item--failed");
      const actions = document.createElement("div");
      actions.className = "pending__actions";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "pending__retry";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", () => uploadSingleSpaceFile(item));
      actions.append(retryBtn);
      box.append(actions);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "pending__remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove attachment");
    remove.addEventListener("click", () => {
      if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
      state.pending = state.pending.filter((p) => p.uid !== item.uid);
      renderPending();
    });

    box.append(remove);
    els.pending.append(box);
  }
}

async function uploadSingleSpaceFile(item) {
  if (!item?.file) return;
  item.uploading = true;
  item.failed = false;
  renderPending();
  try {
    const uploadToken = await currentToken();
    const uploadUrl = state.slug
      ? `/api/files?space=${encodeURIComponent(state.slug)}`
      : "/api/files";
    const res = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        ...(uploadToken ? { authorization: `Bearer ${uploadToken}` } : {}),
        "content-type": item.file.type || "application/octet-stream",
        "x-file-name": encodeURIComponent(item.file.name || "file"),
      },
      body: item.file,
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const error = new Error(data?.error || "Upload failed.");
      error.status = res.status;
      throw error;
    }
    Object.assign(item, data.file, { uid: item.uid, thumb: item.thumb });
    item.uploading = false;
    item.failed = false;
  } catch (error) {
    item.uploading = false;
    item.failed = true;
    toast(error.message || "Attachment upload failed.");
    if (error.status === 401) handleLostAccess();
  }
  renderPending();
}

async function addFiles(files) {
  for (const file of [...files].slice(0, 10)) {
    if (file.size > MAX_FILE_BYTES) {
      toast(`${file.name || "That file"} is over 25 MB.`);
      continue;
    }
    const uid = Math.random().toString(36).slice(2);
    const previewable = file.type.startsWith("image/") || file.type.startsWith("video/");
    const thumb = previewable ? URL.createObjectURL(file) : null;
    const kind = file.type.startsWith("image/")
      ? "image"
      : file.type.startsWith("video/")
        ? "video"
        : "file";
    const item = {
      uid,
      file,
      kind,
      name: file.name || "file",
      type: file.type,
      size: file.size,
      thumb,
      uploading: true,
      failed: false,
    };
    state.pending.push(item);
    await uploadSingleSpaceFile(item);
  }
}

els.attachBtn.addEventListener("click", () => {
  els.fileInput.removeAttribute("accept");
  els.fileInput.click();
});

els.fileInput.addEventListener("change", () => {
  if (els.fileInput.files?.length) addFiles(els.fileInput.files);
  els.fileInput.value = "";
});

document.addEventListener("paste", (event) => {
  if (!state.user) return;
  const files = event.clipboardData?.files;
  if (files && files.length) {
    // A pasted image or video (a screenshot, a copied file) goes in as an
    // attachment instead of dumping binary text into the composer.
    event.preventDefault();
    addFiles(files);
  }
});

document.addEventListener("dragover", (event) => {
  if (state.user) event.preventDefault();
});

document.addEventListener("drop", (event) => {
  if (!state.user) return;
  const files = event.dataTransfer?.files;
  if (files && files.length) {
    event.preventDefault();
    addFiles(files);
  }
});

/* --------------------------------------------------------------- emoji/gif */

for (const emoji of EMOJIS) {
  els.emojiGrid.append(
    button(emoji, "", () => {
      const input = els.composerInput;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
      input.focus();
      input.setSelectionRange(start + emoji.length, start + emoji.length);
      autosize();
    }),
  );
}

function closePanels(except) {
  for (const panel of [els.emojiPanel, els.gifPanel]) {
    if (panel !== except) panel.classList.add("is-hidden");
  }
}

els.emojiBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  const willOpen = els.emojiPanel.classList.contains("is-hidden");
  closePanels(els.emojiPanel);
  els.emojiPanel.classList.toggle("is-hidden", !willOpen);
});

const gifPickerSpace = createGifPicker({
  root: els.gifPanel,
  platform: "web",
  loadConfig: ({ platform }) => api(`/gif-config?platform=${encodeURIComponent(platform || "web")}`),
  onPick: (media) => {
    state.pending.push({
      ...media,
      uid: Math.random().toString(36).slice(2),
      thumb: media.preview || media.url,
    });
    renderPending();
    closePanels();
    els.composerInput.focus();
  },
  onSaveKey: async (key) => {
    const data = await api("/gifs/key", { method: "POST", body: { key } });
    toast(data.configured ? "GIF search is on for this space." : "GIF key removed.");
  },
  onRequestClose: () => closePanels(),
  tools: {
    link: true,
    upload: true,
    spaceKey: true,
    onUpload: () => {
      closePanels();
      els.fileInput.setAttribute("accept", "image/*");
      els.fileInput.click();
    },
  },
});

els.gifBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  const willOpen = els.gifPanel.classList.contains("is-hidden");
  closePanels(els.gifPanel);
  els.gifPanel.classList.toggle("is-hidden", !willOpen);
  if (willOpen) gifPickerSpace.open();
});

document.addEventListener("click", (event) => {
  if (!els.emojiPanel.contains(event.target) && event.target !== els.emojiBtn) {
    els.emojiPanel.classList.add("is-hidden");
  }
  if (!els.gifPanel.contains(event.target) && event.target !== els.gifBtn) {
    els.gifPanel.classList.add("is-hidden");
  }
});

/* -------------------------------------------------------------- messaging */

function autosize() {
  els.composerInput.style.height = "auto";
  els.composerInput.style.height = `${Math.min(els.composerInput.scrollHeight, 132)}px`;
}

els.composerInput.addEventListener("input", () => {
  autosize();
  saveSpaceDraft();
  handleComposerTyping(els.composerInput.value);
});
els.composerInput.addEventListener("blur", () => clearOutgoingTyping());

els.composerInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    els.composer.requestSubmit();
  }
});

async function sendMessagePayload(body, media, replyTo, existingClientId = null) {
  clearOutgoingTyping();
  const clientId = existingClientId || `c${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const temp = {
    tempId: clientId,
    clientId,
    _pending: true,
    pendingStatus: "sending",
    id: `temp-${clientId}`,
    user_id: state.user?.id,
    name: state.user?.name || "You",
    color: state.user?.color || "#8b7cff",
    avatarUrl: state.profile?.avatarUrl || state.user?.avatarUrl || null,
    body,
    media,
    created_at: Date.now(),
    reply_to: replyTo?.id ?? null,
    reply: replyTo ? { id: replyTo.id, name: replyTo.name, body: replyTo.body, deleted: false } : null,
    reactions: [],
  };

  state.pendingMessages = state.pendingMessages || [];
  state.pendingMessages.push(temp);
  renderThread();
  scrollThreadToBottom();

  const tempConvId = state.activeTempConv?.id || null;
  const deliver = async () => {
    try {
      const endpoint = tempConvId
        ? `/temp-conversations/${tempConvId}/messages`
        : "/messages";
      const data = await api(endpoint, {
        method: "POST",
        body: { body, media, replyTo: replyTo?.id ?? null, clientId },
      });

      temp.pendingStatus = "sent";
      for (const item of media) {
        if (item.kind === "gif") gifPickerSpace.noteSent(item);
      }
      state.pendingMessages = (state.pendingMessages || []).filter((m) => m.tempId !== temp.tempId);

      const serverMessage = data.message;
      if (serverMessage && !state.messages.some((m) => m.id === serverMessage.id)) {
        state.messages.push(serverMessage);
      }
      state.messages.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
      state.pendingMessages = (state.pendingMessages || []).filter((m) => m.clientId !== clientId);
      state.lastId = Math.max(state.lastId, serverMessage?.id || state.lastId);
      renderThread();
    } catch (error) {
      temp.pendingStatus = "failed";
      temp.networkFailed = Boolean(error.isNetwork);
      temp.retryBody = body;
      temp.retryMedia = media;
      temp.retryReply = replyTo;
      renderThread();
      if (error.status === 410 && tempConvId) {
        handleTempConvExpired();
      } else if (error.status === 401) handleLostAccess();
      else toast(error.message);
    }
  };

  // One POST at a time gives the server ids in the order they were sent, so a
  // rapid second message cannot overtake the first and then jump when merged.
  const prior = state.sendChain || Promise.resolve();
  state.sendChain = prior.then(deliver, deliver);
  await state.sendChain;
}

function scrollThreadToBottom() {
  const el = els.messages;
  requestAnimationFrame(() => {
    el.scrollTop = el.scrollHeight;
  });
}

function retryMessage(tempId) {
  const temp = (state.pendingMessages || []).find((m) => m.tempId === tempId);
  if (!temp) return;
  state.pendingMessages = (state.pendingMessages || []).filter((m) => m.tempId !== tempId);
  renderThread();
  sendMessagePayload(temp.retryBody ?? temp.body, temp.retryMedia ?? temp.media, temp.retryReply ?? null, temp.clientId);
}

els.composer.addEventListener("submit", async (event) => {
  event.preventDefault();

  const body = els.composerInput.value.trim();
  const ready = state.pending.filter((item) => !item.uploading && !item.failed);

  if (!body && !ready.length) return;
  if (state.pending.some((item) => item.uploading)) {
    toast("Hold on — still uploading.");
    return;
  }
  if (state.pending.some((item) => item.failed)) {
    toast("Retry or remove failed attachments first.");
    return;
  }

  const media = ready.map(mediaForSend);

  els.composerInput.value = "";
  autosize();
  clearSpaceDraft();
  const replyTo = state.replyTo;
  for (const item of ready) {
    if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
  }
  state.pending = [];
  renderPending();
  clearReply();

  /* Optimistic row is already on screen; persistence runs in the background
   * so the composer stays usable and a slow request cannot freeze chat. */
  sendMessagePayload(body, media, replyTo);
});

/* ------------------------------------------------------------------ menu */

els.meBtn.addEventListener("click", (event) => {
  event.stopPropagation();
  const open = els.meMenu.classList.toggle("is-hidden") === false;
  els.meBtn.setAttribute("aria-expanded", String(open));
});

document.addEventListener("click", () => {
  els.meMenu.classList.add("is-hidden");
  els.meBtn.setAttribute("aria-expanded", "false");
});

els.leaveSpaceBtn.addEventListener("click", async () => {
  const space = state.space;
  if (!space || !state.user || state.user.role === "owner") return;
  if (
    !window.confirm(
      `Leave “${space.name}”? Your messages stay, and you can join again with the space ID.`,
    )
  ) {
    return;
  }

  els.meMenu.classList.add("is-hidden");
  els.meBtn.setAttribute("aria-expanded", "false");

  try {
    await api(`/spaces/${space.id}/leave`, { method: "POST" });
    forgetSpace(space.id);
    toast(`You left “${space.name}”.`);
    leaveCurrentSpace();
  } catch (error) {
    toast(error.message);
  }
});

els.logoutBtn.addEventListener("click", () => doLogout());

/* --------------------------------------------------------------- my spaces */

function forgetSpace(slug) {
  state.spaces = (state.spaces || []).filter((space) => space.id !== slug);
  renderSidebarSpaces();
  if (readStore(LAST_SPACE_KEY) === slug) writeStore(LAST_SPACE_KEY, "");
}

function leaveCurrentSpace() {
  stopPolling();
  stopStream();
  resetSpace();
  state.space = null;
  state.slug = "";
  showHome();
}

async function loadSpaces() {
  els.spacesNote.textContent = "Looking up your spaces…";
  const { spaces } = await knownSpaces();
  state.spaces = spaces;
  state.spacesLoaded = true;
  renderSidebarSpaces();
  renderSpaces();
  renderSpaceNotifSettings();
  loadNotificationPrefs();
}

function spacePref(id) {
  return state.spacePrefs.get(id) || { badge: true, sound: true, level: "all" };
}

function friendPref(id) {
  return state.friendPrefs.get(id) || { badge: true, sound: true, level: "all" };
}

async function loadNotificationPrefs() {
  try {
    const [spacesData, friendsData] = await Promise.all([
      api("/prefs/spaces", { space: "" }),
      api("/prefs/friends", { space: "" }),
    ]);
    state.spacePrefs = new Map(Object.entries(spacesData.spaces || {}));
    state.friendPrefs = new Map(Object.entries(friendsData.friends || {}));
    renderSpaceNotifSettings();
    renderSidebarSpaces();
    renderFriendSidebar(sortFriendsByRecent(state.friendData?.friends || []));
    renderDmSidebar();
  } catch (error) {
    if (error.status === 401) handleLostAccess();
  }
}

async function saveSpacePref(slug, patch) {
  const previous = spacePref(slug);
  state.spacePrefs.set(slug, { ...previous, ...patch });
  renderSidebarSpaces();
  renderSpaceNotifSettings();
  try {
    const data = await api(`/prefs/spaces/${encodeURIComponent(slug)}`, {
      method: "PATCH",
      body: patch,
      space: "",
    });
    if (data.prefs) state.spacePrefs.set(slug, data.prefs);
    return data;
  } catch (error) {
    state.spacePrefs.set(slug, previous);
    renderSidebarSpaces();
    renderSpaceNotifSettings();
    throw error;
  }
}

async function saveFriendPref(accountId, patch) {
  const previous = friendPref(accountId);
  state.friendPrefs.set(accountId, { ...previous, ...patch });
  renderDmSidebar();
  renderFriendSidebar(sortFriendsByRecent(state.friendData?.friends || []));
  try {
    const data = await api(`/prefs/friends/${encodeURIComponent(accountId)}`, {
      method: "PATCH",
      body: patch,
      space: "",
    });
    if (data.prefs) state.friendPrefs.set(accountId, data.prefs);
    return data;
  } catch (error) {
    state.friendPrefs.set(accountId, previous);
    renderDmSidebar();
    renderFriendSidebar(sortFriendsByRecent(state.friendData?.friends || []));
    throw error;
  }
}

function openNotificationDialog(kind, target) {
  if (!els.notifDialog) return;
  state.notifTarget = { kind, id: target.id, name: target.name || "Notifications" };
  const prefs = kind === "space" ? spacePref(target.id) : friendPref(target.id);
  els.notifTitle.textContent = `Notifications for ${state.notifTarget.name}`;
  els.notifSub.textContent =
    kind === "space"
      ? "These settings apply to this space only, for your account."
      : "These settings apply to this friend only, for your account.";
  els.notifBadge.checked = prefs.badge;
  els.notifSound.checked = prefs.sound;
  if (els.notifLevel) {
    const mentionsOpt = els.notifLevel.querySelector('option[value="mentions"]');
    if (mentionsOpt) mentionsOpt.disabled = kind !== "space";
    els.notifLevel.value = prefs.level || "all";
  }
  els.notifStatus.textContent = "";
  closeMenu();
  els.notifDialog.showModal();
}

async function saveNotificationDialogPrefs() {
  const target = state.notifTarget;
  if (!target) return;
  const level = els.notifLevel?.value || "all";
  const patch = {
    badge: els.notifBadge.checked,
    sound: els.notifSound.checked,
    level: target.kind === "dm" && level === "mentions" ? "all" : level,
  };
  els.notifStatus.textContent = "Saving…";
  try {
    if (target.kind === "space") await saveSpacePref(target.id, patch);
    else await saveFriendPref(target.id, patch);
    els.notifStatus.textContent = "Saved.";
  } catch (error) {
    els.notifStatus.textContent = error.message || "Couldn't save.";
    const prefs = target.kind === "space" ? spacePref(target.id) : friendPref(target.id);
    els.notifBadge.checked = prefs.badge;
    els.notifSound.checked = prefs.sound;
    if (els.notifLevel) els.notifLevel.value = prefs.level || "all";
  }
}

function openDisplayNameDialog(space) {
  state.displayNameTarget = space;
  els.displayNameTitle.textContent = `Display name in ${space.name || space.id}`;
  els.displayNameInput.value = state.user?.name || "";
  els.displayNameStatus.textContent = "";
  closeMenu();
  els.displayNameDialog.showModal();
  setTimeout(() => els.displayNameInput.focus(), 0);
}

async function openBannedDialog(space) {
  closeMenu();
  els.bannedTitle.textContent = `Banned users in ${space.name || space.id}`;
  els.bannedList.replaceChildren();
  els.bannedStatus.textContent = "Loading…";
  els.bannedDialog.showModal();
  try {
    const data = await api(`/spaces/${encodeURIComponent(space.id)}/bans`, { space: "" });
    const banned = data.banned || [];
    els.bannedStatus.textContent = banned.length ? "" : "No banned users.";
    for (const person of banned) {
      const row = document.createElement("div");
      row.className = "banned-row";
      const who = document.createElement("span");
      who.className = "banned-row__name";
      who.textContent = person.name || person.username || "Member";
      const unban = button("Unban", "btn btn--ghost btn--small", async () => {
        try {
          await api(`/members/${person.id}/ban`, {
            method: "POST",
            body: { banned: false },
            space: space.id,
          });
          unban.disabled = true;
          row.remove();
          els.bannedStatus.textContent = "Member unbanned.";
        } catch (error) { toast(error.message); }
      });
      row.append(who, unban);
      els.bannedList.append(row);
    }
  } catch (error) {
    els.bannedStatus.textContent = error.message || "Couldn't load banned users.";
  }
}

function renderSpaceNotifSettings() {
  const container = els.settingsSpaceNotifications;
  if (!container) return;
  container.replaceChildren();
  const spaces = state.spaces || [];
  if (!spaces.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "Join a space to configure its notifications.";
    container.append(empty);
    return;
  }
  for (const space of spaces) {
    const prefs = spacePref(space.id);
    const row = document.createElement("div");
    row.className = "space-notif-row";
    const name = document.createElement("span");
    name.className = "space-notif-row__name";
    name.textContent = space.name || space.id;
    const badge = document.createElement("label");
    badge.className = "check space-notif-row__check";
    const badgeInput = document.createElement("input");
    badgeInput.type = "checkbox";
    badgeInput.checked = prefs.badge;
    badgeInput.addEventListener("change", () => {
      saveSpacePref(space.id, { badge: badgeInput.checked }).catch((error) => toast(error.message));
    });
    const badgeLabel = document.createElement("span");
    badgeLabel.textContent = "Badge";
    badge.append(badgeInput, badgeLabel);
    const sound = document.createElement("label");
    sound.className = "check space-notif-row__check";
    const soundInput = document.createElement("input");
    soundInput.type = "checkbox";
    soundInput.checked = prefs.sound;
    soundInput.addEventListener("change", () => {
      saveSpacePref(space.id, { sound: soundInput.checked }).catch((error) => toast(error.message));
    });
    const soundLabel = document.createElement("span");
    soundLabel.textContent = "Sound";
    sound.append(soundInput, soundLabel);
    const levelSel = document.createElement("select");
    levelSel.className = "input input--small";
    levelSel.style.maxWidth = "120px";
    for (const [val, txt] of [["all", "All"], ["mentions", "Mentions"], ["muted", "Muted"]]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = txt;
      levelSel.append(opt);
    }
    levelSel.value = prefs.level || "all";
    levelSel.addEventListener("change", () => {
      saveSpacePref(space.id, { level: levelSel.value }).catch((error) => toast(error.message));
    });
    row.append(name, levelSel, badge, sound);
    container.append(row);
  }
}

function renderSpaces() {
  els.spacesList.replaceChildren();
  const spaces = state.spaces ?? [];

  els.spacesNote.textContent = spaces.length
    ? "Every space this device or network created or joined. Renaming keeps the space ID; deleting removes the space for everyone."
    : "No spaces found on this device or network yet. Create one or join one with its ID.";

  for (const space of spaces) {
    const li = document.createElement("li");
    li.className = "space-row";

    const avatar = spaceAvatarEl(space.name, space.iconUrl, "space-avatar--md");
    const info = document.createElement("div");
    info.className = "space-row__info";

    const title = document.createElement("div");
    title.className = "space-row__title";
    const name = document.createElement("strong");
    name.textContent = space.name;
    title.append(name);

    if (space.role === "owner" || space.role === "admin") {
      const tag = document.createElement("span");
      tag.className = `person__tag${space.role === "admin" ? " person__tag--admin" : ""}`;
      tag.textContent = space.role;
      title.append(tag);
    }

    const meta = document.createElement("div");
    meta.className = "space-row__meta";
    const people = space.members == null ? "" : ` · ${space.members} ${space.members === 1 ? "member" : "members"}`;
    meta.textContent = `${space.id} · ${space.you || "you"}${people}`;
    meta.title = `Space ID: ${space.id} (can't be changed)`;

    info.append(title, meta);

    const actions = document.createElement("div");
    actions.className = "space-row__actions";

    actions.append(
      button(space.id === state.slug ? "Open" : "Switch", "btn btn--ghost btn--small", () => {
        els.spacesDialog.close();
        if (space.id === state.slug) return;
        switchSpace(space);
      }),
    );

    if (space.role === "owner" || space.role === "admin") {
      actions.append(
        button("Picture", "btn btn--ghost btn--small", () => openSpacePictureDialog(space)),
      );
    }

    if (space.role === "owner") {
      actions.append(
        button("Rename", "btn btn--ghost btn--small", () => openRename(space)),
        button("Delete", "btn btn--ghost btn--small btn--danger-ghost", () => deleteSpace(space)),
      );
    } else {
      actions.append(
        button("Leave", "btn btn--ghost btn--small btn--danger-ghost", () => leaveSpace(space)),
      );
    }

    li.append(avatar, info, actions);
    li.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openSpaceMenu(space, event.clientX, event.clientY);
    });
    attachLongPress(li, (x, y) => openSpaceMenu(space, x, y));
    els.spacesList.append(li);
  }
}

function openRename(space) {
  state.renameSlug = space.id;
  state.renameTarget = space;
  els.renameInput.value = space.name;
  els.renameId.textContent = `Space ID: ${space.id} — this can't be changed.`;
  els.renameError.hidden = true;
  els.renameSave.disabled = false;
  els.renameDialog.showModal();
  setTimeout(() => {
    els.renameInput.focus();
    els.renameInput.select();
  }, 0);
}

async function leaveSpace(space) {
  if (!window.confirm(`Leave “${space.name}”? Your messages stay, and you can join again with the space ID.`)) {
    return;
  }

  try {
    const device = await ensureIdentity(space);
    if (!device) throw new Error("That space can't be recognized from this network.");
    await api(`/spaces/${space.id}/leave`, {
      method: "POST",
      body: { device },
      space: "",
    });
    forgetSpace(space.id);
    const wasCurrent = state.slug === space.id;
    if (wasCurrent) leaveCurrentSpace();
    els.spacesDialog.close();
    toast(`You left “${space.name}”.`);
    if (!wasCurrent) await loadSpaces();
  } catch (error) {
    toast(error.message);
  }
}

async function deleteSpace(space) {
  if (!window.confirm(`Delete “${space.name}” for everyone? Every message and file goes with it.`)) {
    return;
  }
  if (!window.confirm(`Last check — permanently delete “${space.name}”? The name becomes free.`)) {
    return;
  }

  try {
    const device = await ensureIdentity(space);
    if (!device) throw new Error("That space can't be recognized from this network.");
    await api(`/spaces/${space.id}`, {
      method: "DELETE",
      body: { device },
      space: "",
    });
    forgetSpace(space.id);
    const wasCurrent = state.slug === space.id;
    if (wasCurrent) leaveCurrentSpace();
    els.spacesDialog.close();
    toast(`Deleted “${space.name}”.`);
    if (!wasCurrent) await loadSpaces();
  } catch (error) {
    toast(error.message);
  }
}

/* ----------------------------------------------------------- jump back in */

const HOME_TITLE = "Your own corner of the internet";
const HOME_SUB =
  "Create a space and share its ID, or join a space someone gave you. No passwords — this device stays signed in until you log out.";

let homeRecallSeq = 0;

function resetHomeHead() {
  els.homeTitle.textContent = HOME_TITLE;
  els.homeSub.textContent = HOME_SUB;
}

function homeSpaceRow(title, meta, actions, iconUrl) {
  const li = document.createElement("li");
  li.className = "space-row";

  const info = document.createElement("div");
  info.className = "space-row__info";

  const head = document.createElement("div");
  head.className = "space-row__title";
  const name = document.createElement("strong");
  name.textContent = title;
  head.append(name);

  const sub = document.createElement("div");
  sub.className = "space-row__meta";
  sub.textContent = meta;

  info.append(head, sub);

  const box = document.createElement("div");
  box.className = "space-row__actions";
  for (const action of actions) {
    box.append(
      button(action.label, action.className || "btn btn--ghost btn--small", action.onClick),
    );
  }

  li.append(spaceAvatarEl(title, iconUrl, "space-avatar--md"), info, box);
  return li;
}

/**
 * The spaces this account belongs to. Accounts replaced device identities, so
 * this is the only source of "my spaces" now.
 */
async function knownSpaces() {
  try {
    const data = await api("/spaces/mine", { space: "" });
    const spaces = Array.isArray(data.spaces) ? data.spaces.map((space) => ({ ...space, mine: true })) : [];
    return { spaces, name: accountEmail() };
  } catch {
    return { spaces: [], name: "" };
  }
}

/** Kept for older call sites: accounts authorise everything now. */
async function ensureIdentity() {
  return true;
}

async function switchSpace(space) {
  if (!space?.id) return;
  if (space.id === state.slug) {
    closeDmView();
    return;
  }
  saveSpaceDraft(true);
  clearOutgoingTyping();
  state.spaceAnchored = false;
  els.jumpLatestBar?.classList.add("is-hidden");
  state.pulses = [];
  renderPulseBar();
  const seq = (state.spaceSeq += 1);
  closeDmView();
  stopPolling();
  stopStream();
  rememberLocation("space", space.id, space.name || space.id);
  history.replaceState(null, "", `/s/${space.id}`);
  state.slug = space.id;
  state.space = space;
  els.spaceLabel.textContent = space.name || space.id;
  restoreSpaceDraft();
  els.messages.replaceChildren();
  const cachedSpace = state.spaceCache.get(space.id);
  if (cachedSpace && Date.now() - cachedSpace.at < 300000) {
    state.messages = cachedSpace.messages.slice();
    state.members = cachedSpace.members ?? [];
    state.pinned = cachedSpace.pinned ?? [];
    renderThread({ scrollToBottom: true });
    renderMembers();
    renderPinned();
  } else {
    const loading = document.createElement("p");
    loading.className = "empty";
    loading.textContent = "Opening space…";
    els.messages.append(loading);
  }
  renderSidebarSpaces();
  try {
    const status = await api("/status", { space: space.id, auth: true });
    if (seq !== state.spaceSeq) return;
    if (!status.member) {
      toast("You're not a member of that space anymore.");
      loadSidebarSpaces();
      showHome();
      return;
    }
    await enterApp(status.member, status.space);
  } catch (error) {
    if (seq !== state.spaceSeq) return;
    toast(error.message || "Couldn't open that space.");
    loadSidebarSpaces();
  }
}

async function homeLeave(space) {
  if (
    !window.confirm(
      `Leave “${space.name}”? Your messages stay, and you can join again with the space ID.`,
    )
  ) {
    return;
  }

  try {
    const device = await ensureIdentity(space);
    if (!device) throw new Error("That space can't be recognized from this network.");
    await api(`/spaces/${space.id}/leave`, { method: "POST", body: { device }, space: "" });
    forgetSpace(space.id);
    toast(`You left “${space.name}”.`);
    await loadHomeRecall();
  } catch (error) {
    toast(error.message);
  }
}

async function homeDelete(space) {
  if (!window.confirm(`Delete “${space.name}” for everyone? Every message and file goes with it.`)) {
    return;
  }
  if (!window.confirm(`Last check — permanently delete “${space.name}”? The name becomes free.`)) {
    return;
  }

  try {
    const device = await ensureIdentity(space);
    if (!device) throw new Error("That space can't be recognized from this network.");
    await api(`/spaces/${space.id}`, { method: "DELETE", body: { device }, space: "" });
    forgetSpace(space.id);
    toast(`Deleted “${space.name}”.`);
    await loadHomeRecall();
  } catch (error) {
    toast(error.message);
  }
}

async function loadHomeRecall() {
  const seq = (homeRecallSeq += 1);
  els.homeMineList.replaceChildren();
  els.homeJoinedList.replaceChildren();
  els.homeMine.classList.add("is-hidden");
  els.homeJoined.classList.add("is-hidden");
  els.homeRecallNote.textContent = "Looking up your spaces…";

  let spaces = [];
  try {
    const data = await api("/spaces/mine", { space: "" });
    spaces = Array.isArray(data.spaces) ? data.spaces : [];
  } catch (error) {
    if (seq === homeRecallSeq) els.homeRecallNote.textContent = error.message;
    return;
  }
  if (seq !== homeRecallSeq) return;

  const owned = spaces.filter((space) => space.role === "owner");
  const joined = spaces.filter((space) => space.role !== "owner");

  els.homeTitle.textContent = spaces.length ? "Your spaces" : HOME_TITLE_FALLBACK;
  els.homeSub.textContent = spaces.length
    ? "Everything here is tied to your account, so it follows you to any device."
    : HOME_SUB;

  els.homeRecallNote.textContent = spaces.length
    ? ""
    : "No spaces yet. Create your own, or join one with the space ID someone shared.";

  for (const space of owned) {
    els.homeMineList.append(
      homeSpaceRow(
        space.name,
        `${space.you} · Owner · ${space.id} · ${space.members} member${space.members === 1 ? "" : "s"}`,
        [
          { label: "Open", onClick: () => switchSpace(space) },
          {
            label: "Delete",
            className: "btn btn--ghost btn--small btn--danger-ghost",
            onClick: () => homeDelete(space),
          },
        ],
        space.iconUrl,
      ),
    );
  }

  for (const space of joined) {
    els.homeJoinedList.append(
      homeSpaceRow(
        space.name,
        `${space.you} · ${space.role === "admin" ? "Admin" : "Member"} · ${space.id}`,
        [
          { label: "Open", onClick: () => switchSpace(space) },
          {
            label: "Leave",
            className: "btn btn--ghost btn--small btn--danger-ghost",
            onClick: () => homeLeave(space),
          },
        ],
        space.iconUrl,
      ),
    );
  }

  if (owned.length) els.homeMine.classList.remove("is-hidden");
  if (joined.length) els.homeJoined.classList.remove("is-hidden");
  state.spaces = spaces;
  renderSidebarSpaces();
}

els.spacesBtn.addEventListener("click", () => {
  els.meMenu.classList.add("is-hidden");
  els.meBtn.setAttribute("aria-expanded", "false");
  state.spaces = [];
  renderSpaces();
  els.spacesDialog.showModal();
  loadSpaces();
});

els.spacesClose.addEventListener("click", () => els.spacesDialog.close());

els.spacesDialog.addEventListener("click", (event) => {
  if (event.target === els.spacesDialog) els.spacesDialog.close();
});

els.renameClose.addEventListener("click", () => els.renameDialog.close());
els.renameCancel.addEventListener("click", () => els.renameDialog.close());

els.renameDialog.addEventListener("click", (event) => {
  if (event.target === els.renameDialog) els.renameDialog.close();
});

els.renameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const slug = state.renameSlug;
  if (!slug) return;

  const name = els.renameInput.value.trim();
  if (name.length < 2) {
    els.renameError.textContent = "The space name needs 2+ characters.";
    els.renameError.hidden = false;
    return;
  }

  els.renameError.hidden = true;
  els.renameSave.disabled = true;

  try {
    const device = await ensureIdentity(state.renameTarget ?? { id: slug });
    if (!device) throw new Error("That space can't be recognized from this network.");

    const data = await api(`/spaces/${slug}`, {
      method: "PATCH",
      body: { name, device },
      space: "",
    });

    if (state.slug === slug && state.space) {
      state.space.name = data.space.name;
      els.spaceLabel.textContent = data.space.name;
      els.spaceLabel.title = `Space ID: ${slug}`;
      document.title = `${data.space.name} — Cove`;
    }

    els.renameDialog.close();
    toast(`Renamed to “${data.space.name}”.`);
    await loadSpaces();
  } catch (error) {
    els.renameError.textContent = error.message;
    els.renameError.hidden = false;
  } finally {
    els.renameSave.disabled = false;
  }
});

/* ---------------------------------------------------------------- guest mode */

let guestModeTarget = null;

async function openGuestModeDialog(space) {
  guestModeTarget = space;
  els.guestModeToggle.checked = Boolean(space.allowGuest);
  els.guestModeError.hidden = true;
  els.guestModeSave.disabled = true;
  els.guestModeSave.textContent = "Save";
  els.guestModeDialog.showModal();

  try {
    const data = await api(`/space/guest-access?space=${encodeURIComponent(space.id)}`, { space: "" });
    if (guestModeTarget !== space) return;
    space.allowGuest = Boolean(data.allowGuest);
    els.guestModeToggle.checked = space.allowGuest;
  } catch (error) {
    if (guestModeTarget !== space) return;
    els.guestModeError.textContent = error.message;
    els.guestModeError.hidden = false;
  } finally {
    if (guestModeTarget === space) els.guestModeSave.disabled = false;
  }
}

async function saveGuestMode() {
  const space = guestModeTarget;
  if (!space) return;
  const allowGuest = els.guestModeToggle.checked;
  els.guestModeSave.disabled = true;
  els.guestModeSave.textContent = "Saving…";
  els.guestModeError.hidden = true;

  try {
    const data = await api(`/space/guest-access?space=${encodeURIComponent(space.id)}`, {
      method: "POST",
      body: { allowGuest },
      space: "",
    });
    space.allowGuest = Boolean(data.allowGuest);
    if (state.space?.id === space.id) state.space.allowGuest = space.allowGuest;
    const listed = (state.spaces || []).find((item) => item.id === space.id);
    if (listed) listed.allowGuest = space.allowGuest;
    renderSidebarSpaces();
    els.guestModeDialog.close();
    toast(space.allowGuest ? "Guest mode is on." : "Guest mode is off.");
  } catch (error) {
    els.guestModeError.textContent = error.message;
    els.guestModeError.hidden = false;
  } finally {
    els.guestModeSave.disabled = false;
    els.guestModeSave.textContent = "Save";
  }
}

els.guestModeClose.addEventListener("click", () => els.guestModeDialog.close());
els.guestModeCancel.addEventListener("click", () => els.guestModeDialog.close());
els.guestModeSave.addEventListener("click", saveGuestMode);
els.guestModeDialog.addEventListener("click", (event) => {
  if (event.target === els.guestModeDialog) els.guestModeDialog.close();
});

/* ------------------------------------------------------------------- share */

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`Copied ${label}`);
  } catch {
    window.prompt("Copy this:", text);
  }
}

els.shareBtn.addEventListener("click", () => {
  els.shareId.textContent = state.space?.id ?? "";
  els.shareLink.value = state.space ? `${location.origin}/s/${state.space.id}` : "";
  els.shareDialog.showModal();
});

els.shareClose.addEventListener("click", () => els.shareDialog.close());

els.shareDialog.addEventListener("click", (event) => {
  if (event.target === els.shareDialog) els.shareDialog.close();
});

els.copyId.addEventListener("click", () => {
  if (state.space) copyText(state.space.id, "space ID");
});

els.copyLink.addEventListener("click", () => {
  if (state.space) copyText(`${location.origin}/s/${state.space.id}`, "invite link");
});

/* ------------------------------------------------------------------- boot */

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.user) {
    refresh().catch((error) => {
      if (error.status === 401) handleLostAccess();
      else console.error("feed refresh failed", error);
    });
  }
});

async function checkUsernameSetup() {
  try {
    const data = await api("/me/profile", { space: "", auth: true });
    const profile = data.profile;
    if (profile && !profile.hasUsername) {
      els.usernameDialog.showModal();
    } else if (profile) {
      updateProfileUI(profile);
    }
  } catch {}
}

const THEME_PREF_KEY = "cove.appearance.v1";
const SYSTEM_DARK_MQ = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

function resolveThemeName(raw) {
  const val = String(raw || "dark").toLowerCase();
  if (val === "system") {
    return SYSTEM_DARK_MQ && SYSTEM_DARK_MQ.matches ? "light" : "dark";
  }
  return ["dark", "light", "midnight", "amoled"].includes(val) ? val : "dark";
}

function applyAppearance(profile, { animate = false } = {}) {
  const rawTheme = profile?.theme || "dark";
  const resolved = resolveThemeName(rawTheme);
  const accent = profile?.accent || "violet";
  const layout = profile?.layout === "compact" ? "compact" : "comfortable";
  if (animate) {
    document.body.classList.add("theme-animating");
    setTimeout(() => document.body.classList.remove("theme-animating"), 220);
  }
  document.body.dataset.themePref = rawTheme;
  document.body.dataset.theme = resolved;
  document.body.dataset.accent = accent;
  document.body.dataset.layout = layout;
  writeStore(THEME_PREF_KEY, JSON.stringify({ theme: rawTheme, accent, layout }));
}

try {
  const cachedApp = JSON.parse(readStore(THEME_PREF_KEY) || "null");
  if (cachedApp) applyAppearance(cachedApp);
} catch {}

SYSTEM_DARK_MQ?.addEventListener?.("change", () => {
  if ((state.profile?.theme || document.body.dataset.themePref) === "system") {
    applyAppearance(state.profile || { theme: "system", accent: document.body.dataset.accent, layout: document.body.dataset.layout }, { animate: true });
    updateThemePreview();
  }
});

function updateProfileUI(profile) {
  if (!profile) return;
  state.profile = { ...(state.profile || {}), ...profile };
  applyAppearance(state.profile);
  const name = profile.displayName || profile.username || accountEmail();
  els.profileName.textContent = name;
  els.profileUsername.textContent = profile.username ? `@${profile.username}` : "@username";
  setAvatarImage(els.profileAvatar, name, profile.avatarUrl, "#8b7cff");
  setAvatarImage(els.meInitial, name, profile.avatarUrl, "#8b7cff");
  setAvatarImage(els.settingsAvatar, name, profile.avatarUrl, "#8b7cff");
  if (els.meName && !state.user) els.meName.textContent = name;
  if (els.settingsHandle) {
    els.settingsHandle.textContent = profile.username ? `@${profile.username}` : "No username yet";
  }
  if (els.settingsEmail) els.settingsEmail.textContent = profile.email || accountEmail();
  if (els.settingsDisplayName) els.settingsDisplayName.value = profile.displayName || "";
  if (els.settingsBio) els.settingsBio.value = profile.bio || "";
  if (els.settingsUsername) els.settingsUsername.value = profile.username || "";
  if (els.settingsPronouns) els.settingsPronouns.value = profile.pronouns || "";
  if (els.settingsLocation) els.settingsLocation.value = profile.location || "";
  if (els.settingsInterests) els.settingsInterests.value = profile.interests || "";
  if (els.settingsWebsite) els.settingsWebsite.value = profile.website || "";
  if (els.settingsDob) els.settingsDob.value = profile.dateOfBirth || "";
  if (els.settingsDobExact) els.settingsDobExact.checked = Boolean(profile.dobExact);
  if (els.settingsShowBio) els.settingsShowBio.value = profile.showBio || "friends";
  if (els.settingsShowPronouns) els.settingsShowPronouns.value = profile.showPronouns || "friends";
  if (els.settingsShowLocation) els.settingsShowLocation.value = profile.showLocation || "private";
  if (els.settingsShowInterests) els.settingsShowInterests.value = profile.showInterests || "private";
  if (els.settingsShowWebsite) els.settingsShowWebsite.value = profile.showWebsite || "private";
  if (els.settingsShowDob) els.settingsShowDob.value = profile.showDob || "private";
  if (els.settingsShowMutual) els.settingsShowMutual.value = profile.showMutualSpaces || "friends";
  if (els.settingsBanner) {
    els.settingsBanner.replaceChildren();
    els.settingsBanner.classList.toggle("has-image", Boolean(profile.bannerUrl));
    if (profile.bannerUrl) {
      const img = document.createElement("img");
      img.src = profile.bannerUrl;
      img.alt = "";
      els.settingsBanner.append(img);
    }
  }
  if (els.settingsPrivacyFr) els.settingsPrivacyFr.value = profile.privacyFriendRequests || "everyone";
  if (els.settingsPrivacyMsg) els.settingsPrivacyMsg.value = profile.privacyMessages || "friends";
  if (els.settingsPrivacyOnline) els.settingsPrivacyOnline.value = profile.onlineVisibility || "everyone";
  if (els.settingsSound) els.settingsSound.checked = !!profile.sound;
  if (els.settingsDndEnabled) els.settingsDndEnabled.checked = !!profile.dndEnabled;
  if (els.settingsDndStart) els.settingsDndStart.value = profile.dndStart || "22:00";
  if (els.settingsDndEnd) els.settingsDndEnd.value = profile.dndEnd || "07:00";
  if (els.settingsLayout) els.settingsLayout.value = profile.layout === "compact" ? "compact" : "comfortable";
  if (els.settingsTheme) els.settingsTheme.value = profile.theme || "dark";
  if (els.settingsAccent) els.settingsAccent.value = profile.accent || "violet";
  syncAccentSwatches(profile.accent || "violet");
  updateThemePreview();
  if (profile.notif) {
    if (els.settingsNotifMessages) els.settingsNotifMessages.checked = !!profile.notif.messages;
    if (els.settingsNotifRequests) els.settingsNotifRequests.checked = !!profile.notif.requests;
    if (els.settingsNotifAccepts) els.settingsNotifAccepts.checked = !!profile.notif.accepts;
    if (els.settingsNotifUnread) els.settingsNotifUnread.checked = !!profile.notif.unread;
  }
  /* Keep the saved-account entry's name and picture current. */
  if (authState) rememberSession(authState, {
    displayName: profile.displayName,
    username: profile.username,
    avatarUrl: profile.avatarUrl,
    email: profile.email || accountEmail(),
  });
  renderAccountMenus();
}

function spaceSlugFromPath() {
  const match = location.pathname.match(/^\/s\/([a-z0-9-]+)\/?$/i);
  return match ? match[1].toLowerCase() : "";
}

function lastLocation(account) {
  if (!account) return null;
  let all = null;
  try { all = JSON.parse(readStore(LAST_LOCATION_KEY) || "{}"); } catch { all = null; }
  const value = all && all[account];
  return value && value.kind ? value : null;
}

function rememberLocation(kind, id, name) {
  const account = accountId();
  if (!account) return;
  let all = null;
  try { all = JSON.parse(readStore(LAST_LOCATION_KEY) || "{}"); } catch { all = null; }
  if (!all || typeof all !== "object") all = {};
  all[account] = { kind, id: id || "", name: name || "", spaceId: state.slug || "" };
  writeStore(LAST_LOCATION_KEY, JSON.stringify(all));
}

async function boot() {
  // Handle Supabase email confirmation / password reset callbacks: tokens arrive in the URL hash.
  if (location.hash && location.hash.includes("access_token")) {
    const params = new URLSearchParams(location.hash.replace(/^#/, ""));
    const access = params.get("access_token");
    const refresh = params.get("refresh_token");
    const type = params.get("type");
    if (access) {
      try {
        const cfg = await authConfigOnce();
        const res = await fetch(`${cfg.url}/auth/v1/user`, { headers: { apikey: cfg.key, authorization: `Bearer ${access}` } });
        const user = res.ok ? await res.json() : null;
        if (user?.id) {
          writeAuth({ access_token: access, refresh_token: refresh, user, expires_at: Date.now() + 3600000 });
          history.replaceState(null, "", location.pathname + location.search);
          if (type === "recovery") {
            setTimeout(() => { els.resetDialog?.showModal(); }, 100);
          }
        }
      } catch {}
    }
  }

  let slug = spaceSlugFromPath();

  try {
    await authConfigOnce();
  } catch {
    /* the auth screen surfaces the real error when it is used */
  }

  if (!authState) {
    // A guest session lasts until the lease ends; keep it across a reload.
    let guest = null;
    try { guest = JSON.parse(sessionStorage.getItem("cove_guest_session") || "null"); } catch { guest = null; }
    if (guest?.token?.startsWith("guest_") && guest?.space?.id && guest.space.id === slug) {
      state.guestToken = guest.token;
      state.guest = guest.guest || null;
      await enterApp(guest.member, guest.space);
      return;
    }
    showAuth("login", "", slug);
    return;
  }

  /* No explicit /s/ URL: return to this account's last location. */
  const savedLocation = authState ? lastLocation(authState.user.id) : null;
  state.bootRestore = !spaceSlugFromPath() ? savedLocation : null;
  if (!slug) slug = (savedLocation && savedLocation.spaceId) || readStore(LAST_SPACE_KEY) || "";

  const token = await currentToken();
  if (!token) {
    showAuth("login", "Your session expired. Log in again.", slug);
    return;
  }

  state.slug = slug || "";

  if (!slug) {
    showHome();
    return;
  }

  try {
    const status = await api("/status", { space: slug, auth: true });
    state.space = status.space;

    if (status.member) {
      enterApp(status.member, status.space);
      return;
    }
    showGate();
  } catch (error) {
    if (error.status === 404) {
      state.space = null;
      state.slug = "";
      showHome();
      toast("That space no longer exists.");
      return;
    }
    state.space = { id: slug, name: slug };
    showGate(error.message);
  }
}

/* ------------------------------------------------ verify/resend */
els.authResend?.addEventListener("click", async () => {
  const email = els.authEmail.value.trim() || accountEmail();
  if (!email) { toast("Enter your email first."); return; }
  els.authResendStatus.hidden = false;
  els.authResendStatus.textContent = "Sending…";
  try {
    await resendVerificationEmail(email);
    els.authResendStatus.textContent = "Verification email sent.";
    startResendCooldown(60);
  } catch (err) {
    els.authResendStatus.textContent = err.message || "Couldn't send. Try later.";
  }
});
els.authVerifyBack?.addEventListener("click", () => showAuth("login"));

/* ------------------------------------------------ password reset */
els.resetForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.resetError.hidden = true;
  const p = els.resetPassword.value;
  const c = els.resetConfirm.value;
  if (p.length < 6) { els.resetError.textContent = "Password needs at least 6 characters."; els.resetError.hidden = false; return; }
  if (p !== c) { els.resetError.textContent = "Passwords don't match."; els.resetError.hidden = false; return; }
  try {
    await updatePassword(p);
    els.resetDialog.close();
    writeAuth(null);
    showAuth("login", "Password updated. Log in with your new password.");
  } catch (err) {
    els.resetError.textContent = err.message || "Couldn't update password.";
    els.resetError.hidden = false;
  }
});

/* ------------------------------------------------ username setup */
els.usernameForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.usernameError.hidden = true;
  const u = els.usernameInput.value.trim();
  try {
    await api("/me/profile", { method: "PATCH", body: { username: u }, space: "" });
    els.usernameDialog.close();
    checkUsernameSetup();
    toast("Username saved.");
  } catch (err) {
    els.usernameError.textContent = err.message || "Couldn't save username.";
    els.usernameError.hidden = false;
  }
});

/* ------------------------------------------------ friends */
els.navFriends?.addEventListener("click", async () => {
  rememberLocation("friends", "", "");
  els.friendsDialog.showModal();
  await loadFriends();
});
els.friendsClose?.addEventListener("click", () => els.friendsDialog.close());

async function loadFriends() {
  try {
    const data = await api("/friends", { space: "", auth: true });
    state.friendData = data;
    renderFriends(data);
  } catch {}
}

const FRIEND_SIDEBAR_LIMIT = 25;

/* Most recently contacted first, then friends added most recently. */
function sortFriendsByRecent(friends, lastSeen = new Map()) {
  return friends
    .slice()
    .sort((a, b) => {
      const aAt = Math.max(lastSeen.get(String(a.id)) || 0, a.friendsSince || 0);
      const bAt = Math.max(lastSeen.get(String(b.id)) || 0, b.friendsSince || 0);
      return bAt - aAt;
    })
    .slice(0, FRIEND_SIDEBAR_LIMIT);
}

/* Friends under the sidebar's Friends heading; each row opens a direct message. */
/* Contacts are listed once, under Direct messages, with their conversation
 * previews and unread badges; the old duplicate rows under Friends are gone.
 * The Friends page itself is unchanged. */
function renderFriendSidebar() {
  const list = els.friendList;
  if (!list) return;
  list.replaceChildren();
}

/* keeps the sidebar friends list and the pending-request badge in sync */
/* Friends and the DM sidebar both need the conversation list; share one
   request (and one in-flight promise) instead of fetching it twice. */
let dmsInFlight = null;
function fetchDms() {
  if (dmsInFlight) return dmsInFlight;
  dmsInFlight = api("/dms", { space: "", auth: true })
    .catch(() => ({ conversations: [] }))
    .finally(() => { dmsInFlight = null; });
  return dmsInFlight;
}

let friendsInFlight = null;
function refreshFriends() {
  if (friendsInFlight) return friendsInFlight;
  if (!els.friendList && !els.friendsBadge) return Promise.resolve();
  friendsInFlight = (async () => {
  try {
    const [friendsData, dmsData] = await Promise.all([
      api("/friends", { space: "", auth: true }),
      fetchDms(),
    ]);
    state.friendData = friendsData;
    if (Array.isArray(dmsData.conversations)) {
      state.dmConversations = dmsData.conversations;
      syncFriendConversationNotifications(state.dmConversations);
    }
    renderDmSidebar();
    const lastSeen = new Map();
    for (const conversation of dmsData.conversations || []) {
      if (conversation.other?.id) {
        lastSeen.set(
          String(conversation.other.id),
          conversation.lastMessage?.createdAt || conversation.createdAt || 0,
        );
      }
    }
    renderFriendSidebar(sortFriendsByRecent(friendsData.friends || [], lastSeen));

    const count = (friendsData.pending || []).length;
    els.friendsBadge.hidden = !count;
    if (count) els.friendsBadge.textContent = count;
  } catch {}
  })().finally(() => { friendsInFlight = null; });
  return friendsInFlight;
}

function renderFriends(data) {
  const content = els.friendsContent;
  content.replaceChildren();
  const tab = document.querySelector(".friends-tabs .is-active")?.dataset.tab || "all";
  const makePerson = (id, avatarUrl, labelText) => {
    const span = document.createElement("span");
    span.className = "list__person";
    span.dataset.account = String(id || "");
    span.append(avatarEl(labelText, null, avatarUrl));
    const text = document.createElement("span");
    text.textContent = labelText;
    span.append(text);
    return span;
  };
  const makeActionBtn = (label, cls, action, id) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.dataset.action = action;
    b.dataset.id = String(id || "");
    b.textContent = label;
    return b;
  };
  const addEmpty = (msg) => {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = msg;
    content.append(p);
  };
  if (tab === "all") {
    (data.friends || []).forEach((f) => {
      const row = document.createElement("div");
      row.className = "list__row";
      row.append(
        makePerson(f.id, f.avatarUrl, `@${f.username || "user"} — ${f.displayName || ""}`),
        makeActionBtn("Message", "btn btn--ghost btn--small", "msg", f.id),
        " ",
        makeActionBtn("Notifications", "btn btn--ghost btn--small", "notify-friend", f.id),
        " ",
        makeActionBtn("Remove", "btn btn--ghost btn--small", "remove", f.id),
      );
      content.appendChild(row);
    });
    if (!(data.friends || []).length) addEmpty("No friends yet. Search above to add someone.");
  } else if (tab === "pending") {
    (data.pending || []).forEach((r) => {
      const row = document.createElement("div");
      row.className = "list__row";
      row.append(
        makePerson(r.from.id, r.from.avatarUrl, `@${r.from.username || "user"} wants to be friends`),
        makeActionBtn("Accept", "btn btn--primary btn--small", "accept", r.requestId),
        " ",
        makeActionBtn("Reject", "btn btn--ghost btn--small", "reject", r.requestId),
      );
      content.appendChild(row);
    });
    if (!(data.pending || []).length) addEmpty("No pending requests.");
  } else if (tab === "sent") {
    (data.sent || []).forEach((r) => {
      const row = document.createElement("div");
      row.className = "list__row";
      row.append(
        makePerson(r.to.id, r.to.avatarUrl, `@${r.to.username || "user"}`),
        makeActionBtn("Cancel", "btn btn--ghost btn--small", "cancel", r.requestId),
      );
      content.appendChild(row);
    });
    if (!(data.sent || []).length) addEmpty("No sent requests.");
  } else if (tab === "blocked") {
    (data.blocked || []).forEach((u) => {
      const row = document.createElement("div");
      row.className = "list__row";
      row.append(
        makePerson(u.id, u.avatarUrl, `@${u.username || "user"}`),
        makeActionBtn("Unblock", "btn btn--ghost btn--small", "unblock", u.id),
      );
      content.appendChild(row);
    });
    if (!(data.blocked || []).length) addEmpty("No blocked users.");
  }
  // badge
  const pendingCount = (data.pending || []).length;
  if (pendingCount) { els.friendsBadge.hidden = false; els.friendsBadge.textContent = pendingCount; }
  else els.friendsBadge.hidden = true;
  renderFriendSidebar(sortFriendsByRecent(data.friends || []));
}

document.querySelectorAll(".friends-tabs .tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".friends-tabs .tab-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    loadFriends();
  });
});

let friendSearchTimer = null;
let friendSearchSeq = 0;

els.friendSearch?.addEventListener("input", () => {
  clearTimeout(friendSearchTimer);
  const q = els.friendSearch.value.trim();
  const seq = (friendSearchSeq += 1);
  els.friendSearchResults.replaceChildren();
  if (q.length < 2) return;
  friendSearchTimer = setTimeout(async () => {
    try {
      const data = await api(`/users/search?q=${encodeURIComponent(q)}`, { space: "", auth: true });
      if (seq !== friendSearchSeq) return;
      els.friendSearchResults.replaceChildren();
      const users = data.users || [];
      if (!users.length) {
        const empty = document.createElement("p");
        empty.className = "hint";
        empty.textContent = "No matching users found.";
        els.friendSearchResults.appendChild(empty);
        return;
      }
      users.forEach((u) => {
        const row = document.createElement("div");
        row.className = "list__row";
        const person = document.createElement("span");
        person.className = "list__person";
        person.dataset.account = String(u.id || "");
        person.append(avatarEl(u.displayName || u.username || "User", null, u.avatarUrl));
        const label = document.createElement("span");
        label.textContent = `@${u.username || "user"} — ${u.displayName || ""}`;
        person.append(label);
        const addBtn = document.createElement("button");
        addBtn.type = "button";
        addBtn.className = "btn btn--primary btn--small";
        addBtn.dataset.action = "add";
        addBtn.dataset.id = String(u.id || "");
        addBtn.textContent = "Add friend";
        row.append(person, addBtn);
        els.friendSearchResults.appendChild(row);
      });
    } catch {}
  }, 250);
});

els.friendsContent?.addEventListener("click", async (e) => {
  const person = e.target.closest("[data-account]");
  if (person && !e.target.closest("button")) {
    openProfile(person.dataset.account);
    return;
  }
  const btn = e.target.closest("button");
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;
  try {
    if (action === "add") await api("/friends/request", { method: "POST", body: { accountId: id }, space: "" });
    if (action === "accept") await api(`/friends/requests/${id}/accept`, { method: "POST", space: "" });
    if (action === "reject") await api(`/friends/requests/${id}/reject`, { method: "POST", space: "" });
    if (action === "cancel") await api(`/friends/requests/${id}/cancel`, { method: "POST", space: "" });
    if (action === "remove") await api(`/friends/${id}`, { method: "DELETE", space: "" });
    if (action === "unblock") await api(`/blocks/${id}`, { method: "DELETE", space: "" });
    if (action === "msg") await openDm(id);
    if (action === "notify-friend") {
      const friend = (state.friendData?.friends || []).find((item) => item.id === id);
      if (friend) openNotificationDialog("friend", { id: friend.id, name: friend.displayName || friend.username });
    }
    loadFriends();
  } catch (err) { toast(err.message || "Action failed."); }
});
els.friendsContent?.addEventListener("contextmenu", (event) => {
  const person = event.target.closest("[data-account]");
  if (!person) return;
  event.preventDefault();
  const friend = (state.friendData?.friends || []).find((item) => item.id === person.dataset.account);
  if (friend) openFriendMenu(friend, event.clientX, event.clientY);
});

els.friendSearchResults?.addEventListener("click", async (e) => {
  const person = e.target.closest("[data-account]");
  if (person && !e.target.closest("button")) {
    openProfile(person.dataset.account);
    return;
  }
  const btn = e.target.closest("button");
  if (!btn) return;
  try {
    await api("/friends/request", { method: "POST", body: { accountId: btn.dataset.id }, space: "" });
    toast("Request sent.");
    loadFriends();
  } catch (err) { toast(err.message || "Failed."); }
});

/* ------------------------------------------------ direct messages */

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

/** Adds text to an element without innerHTML; only http(s) URLs become links. */
function linkifyInto(element, value) {
  const text = String(value ?? "");
  const pattern = /((?:https?:\/\/|www\.)[^\s<>]+)/gi;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) element.append(document.createTextNode(text.slice(last, match.index)));
    let label = match[0];
    let trailing = "";
    while (/[.,!?;:)\]'"”’]$/.test(label)) {
      trailing = label.slice(-1) + trailing;
      label = label.slice(0, -1);
    }
    let href = label.startsWith("www.") ? `https://${label}` : label;
    try {
      const url = new URL(href);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("unsafe");
      const link = document.createElement("a");
      link.href = url.href;
      link.textContent = label;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      element.append(link);
    } catch {
      element.append(document.createTextNode(label));
    }
    if (trailing) element.append(document.createTextNode(trailing));
    last = match.index + match[0].length;
  }
  if (last < text.length) element.append(document.createTextNode(text.slice(last)));
  return element;
}

function tinyAvatarHtml(url, name) {
  if (url) {
    return `<img class="avatar avatar--sm avatar--img" src="${escapeHtml(url)}" alt="" loading="lazy">`;
  }
  return `<span class="avatar avatar--sm">${escapeHtml(initial(name))}</span>`;
}

function dmConversationFor(accountId) {
  return (state.dmConversations || []).find((conversation) => conversation.other?.id === accountId) || null;
}

function showDmHome() {
  saveDmDraft();
  stopDmStream();
  stopDmPolling();
  state.dm.conversationId = null;
  state.dm.other = null;
  state.dm.messages = [];
  state.dm.pending = [];
  els.app.classList.add("app--dm");
  els.dmView?.classList.remove("is-hidden");
  els.dmThread?.classList.add("is-hidden");
  els.dmEmpty?.classList.remove("is-hidden");
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
}

function closeDmView() {
  clearOutgoingTyping();
  state.dm.requestSeq += 1;
  saveDmDraft();
  stopDmStream();
  stopDmPolling();
  state.dm.anchored = false;
  els.dmJumpLatestBar?.classList.add("is-hidden");
  els.app.classList.remove("app--dm");
  els.dmView?.classList.add("is-hidden");
  els.dmThread?.classList.add("is-hidden");
  els.dmEmpty?.classList.add("is-hidden");
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
}

function saveDmDraft() {
  if (!state.dm.conversationId) return;
  const text = els.dmInput?.value || "";
  state.dm.drafts.set(state.dm.conversationId, {
    text,
    media: state.dm.pendingMedia.slice(),
  });
  scheduleDraftPersist(`dm:${state.dm.conversationId}`, text);
  updateDraftClearButtons();
}

function restoreDmDraft(conversationId) {
  const mem = state.dm.drafts.get(conversationId);
  const persisted = readDraft(`dm:${conversationId}`);
  state.dm.pendingMedia = mem?.media ? mem.media.slice() : [];
  const text = mem?.text ?? persisted ?? "";
  if (els.dmInput) {
    els.dmInput.value = text;
    autosizeDm();
  }
  renderDmPending();
  updateDraftClearButtons();
}

function dmPreviewText(message) {
  if (!message) return "";
  if (message.body) return message.body;
  const media = Array.isArray(message.media) ? message.media : [];
  return media[0]?.name || (media[0]?.kind === "gif" ? "GIF" : "Attachment");
}

function normalizeDmConversations(list) {
  const byId = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const id = Number(item?.id);
    if (!id) continue;
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, item);
      continue;
    }
    const prevTs = Number(prev.lastMessage?.createdAt || prev.lastMessageAt || prev.createdAt || 0);
    const nextTs = Number(item.lastMessage?.createdAt || item.lastMessageAt || item.createdAt || 0);
    byId.set(id, nextTs >= prevTs ? { ...prev, ...item } : { ...item, ...prev });
  }
  return [...byId.values()].sort((a, b) => {
    const aTs = Number(a.lastMessage?.createdAt || a.lastMessageAt || a.createdAt || 0);
    const bTs = Number(b.lastMessage?.createdAt || b.lastMessageAt || b.createdAt || 0);
    if (bTs !== aTs) return bTs - aTs;
    return Number(b.id || 0) - Number(a.id || 0);
  });
}

function upsertDmConversationActivity(conversationId, message, { incrementUnread = false } = {}) {
  const cid = Number(conversationId);
  if (!cid || !message) return;
  const preview = dmPreviewText(message);
  const ts = Number(message.createdAt) || Date.now();
  const nextLast = {
    id: message.id,
    body: preview,
    createdAt: ts,
    mine: Boolean(message.mine),
  };
  const list = Array.isArray(state.dmConversations) ? state.dmConversations.slice() : [];
  const idx = list.findIndex((c) => Number(c.id) === cid);
  if (idx >= 0) {
    const cur = { ...list[idx] };
    const prevTs = Number(cur.lastMessage?.createdAt || cur.lastMessageAt || 0);
    if (!cur.lastMessage || ts >= prevTs) {
      cur.lastMessage = nextLast;
      cur.lastMessageAt = ts;
    }
    if (incrementUnread) cur.unread = (Number(cur.unread) || 0) + 1;
    else if (cid === Number(state.dm.conversationId)) cur.unread = 0;
    list[idx] = cur;
  } else {
    const other =
      cid === Number(state.dm.conversationId) && state.dm.other
        ? state.dm.other
        : message.senderAccountId && message.senderAccountId !== accountId()
          ? {
              id: message.senderAccountId,
              username: message.senderUsername || null,
              displayName: message.senderName || message.senderUsername || "Cove user",
              avatarUrl: message.senderAvatar || null,
              status: "online",
            }
          : null;
    if (!other) return;
    list.push({
      id: cid,
      other,
      unread: incrementUnread ? 1 : 0,
      lastMessage: nextLast,
      createdAt: ts,
      lastMessageAt: ts,
    });
  }
  state.dmConversations = normalizeDmConversations(list);
  renderDmSidebar();
}

async function refreshDmConversations() {
  // Several startup paths ask for this at once; one fetch is enough.
  try {
    const data = await fetchDms();
    state.dmConversations = normalizeDmConversations(data.conversations);
    state.dmRequests = Array.isArray(data.requests) ? data.requests : [];
    syncFriendConversationNotifications(state.dmConversations);
    const active = state.dmConversations.find((conversation) => conversation.id === state.dm.conversationId);
    if (active?.other) {
      state.dm.other = active.other;
      renderDmHeader();
    }
    renderDmSidebar();
    renderDmRequests();
  } catch {}
}

let dmListRefreshTimer = null;
function scheduleDmListRefresh() {
  if (dmListRefreshTimer) clearTimeout(dmListRefreshTimer);
  dmListRefreshTimer = setTimeout(() => {
    dmListRefreshTimer = null;
    refreshDmConversations();
  }, 250);
}

function renderDmSidebar() {
  if (!els.dmList) return;
  const prevScroll = els.dmList.scrollTop;
  els.dmList.replaceChildren();
  const conversations = normalizeDmConversations(state.dmConversations).filter(
    (conversation) => conversation.other && conversation.lastMessage,
  );
  if (!conversations.length) {
    const empty = document.createElement("p");
    empty.className = "sidebar__empty";
    empty.textContent = "No conversations yet";
    els.dmList.append(empty);
    return;
  }
  for (const conversation of conversations) {
    const other = conversation.other;
    const row = document.createElement("button");
    row.type = "button";
    row.className = `sidebar__dm${conversation.id === state.dm.conversationId ? " is-active" : ""}`;
    row.title = `Message ${other.displayName || other.username || "friend"}`;
    row.dataset.conversationId = String(conversation.id);
    const avatar = avatarEl(other.displayName || other.username, "#8b7cff", other.avatarUrl);
    avatar.classList.add("avatar--sm");
    const info = document.createElement("span");
    info.className = "sidebar__dm-info";
    const name = document.createElement("span");
    name.className = "sidebar__dm-name";
    name.textContent = other.displayName || other.username || "Cove user";
    const snippet = document.createElement("span");
    snippet.className = "sidebar__dm-snippet";
    snippet.textContent = conversation.lastMessage.body || "Attachment";
    info.append(name, snippet);
    row.append(avatar, info);
    if (conversation.unread > 0 && friendPref(other.id).badge) {
      const badge = document.createElement("span");
      badge.className = "sidebar__dm-badge";
      badge.textContent = conversation.unread > 9 ? "9+" : String(conversation.unread);
      badge.title = `${conversation.unread} unread`;
      row.append(badge);
    }
    row.addEventListener("click", () => openDm(other.id));
    attachLongPress(row, (x, y) => openDmConversationMenu(conversation, x, y));
    els.dmList.append(row);
  }
  els.dmList.scrollTop = prevScroll;
}

function renderDmRequests() {
  if (!els.dmRequests) return;
  els.dmRequests.replaceChildren();
  for (const request of state.dmRequests || []) {
    if (!request.incoming) continue;
    const card = document.createElement("div");
    card.className = "dm-request";
    const text = document.createElement("span");
    text.className = "dm-request__text";
    text.textContent = `${request.other.displayName || request.other.username} wants to message you`;
    const actions = document.createElement("span");
    actions.className = "dm-request__actions";
    const accept = button("Accept", "btn btn--primary btn--small", async () => {
      try {
        const data = await api(`/dms/requests/${request.id}/accept`, { method: "POST", space: "" });
        await refreshDmConversations();
        if (data.conversationId) await openDm(request.other.id);
      } catch (error) { toast(error.message); }
    });
    const decline = button("Decline", "btn btn--ghost btn--small", async () => {
      try {
        await api(`/dms/requests/${request.id}/decline`, { method: "POST", space: "" });
        await refreshDmConversations();
      } catch (error) { toast(error.message); }
    });
    actions.append(accept, decline);
    card.append(text, actions);
    els.dmRequests.append(card);
  }
}

function renderDmHeader() {
  const other = state.dm.other;
  if (!other) return;
  const name = other.displayName || other.username || "Cove user";
  els.dmName.textContent = name;
  els.dmUsername.textContent = other.username ? `@${other.username}` : "";
  const online = accountOnline(other);
  els.dmStatus.textContent = statusLine(other);
  els.dmStatus.classList.toggle("is-online", online);
  setAvatarImage(els.dmAvatar, name, other.avatarUrl, "#8b7cff");
  els.dmAvatar.classList.add("avatar--lg");
}

function renderDmReply() {
  if (!els.dmReplyPreview) return;
  const reply = state.dm.replyTo;
  els.dmReplyPreview.classList.toggle("is-hidden", !reply);
  if (!reply) return;
  els.dmReplyName.textContent = reply.senderName || "Message";
  els.dmReplyText.textContent = reply.body || "Attachment";
}

function startDmReply(message) {
  state.dm.replyTo = {
    id: message.id,
    senderName: message.mine ? "You" : message.senderName || "Cove user",
    body: message.body || message.media?.[0]?.name || "Attachment",
  };
  renderDmReply();
  els.dmInput?.focus();
}

function clearDmReply() {
  state.dm.replyTo = null;
  renderDmReply();
}

function dmReactionRow(message) {
  const list = message.reactions || [];
  if (!list.length) return null;
  const wrap = document.createElement("div");
  wrap.className = "reactions";
  for (const reaction of list) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `reaction${reaction.mine ? " is-mine" : ""}`;
    chip.title = "See who reacted";
    const emoji = document.createElement("span");
    emoji.textContent = reaction.emoji;
    const count = document.createElement("span");
    count.className = "reaction__count";
    count.textContent = String(reaction.count || 1);
    chip.append(emoji, count);
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      const conversationId = state.dm.conversationId;
      openReactorPopover(
        chip,
        reaction.emoji,
        Boolean(reaction.mine),
        () => api(`/dms/${conversationId}/messages/${message.id}/reactions?emoji=${encodeURIComponent(reaction.emoji)}`, { space: "" }),
        async () => { closeReactorPopover(); await toggleDmReaction(message, reaction.emoji); },
      );
    });
    wrap.append(chip);
  }
  return wrap;
}

async function toggleDmReaction(message, emoji) {
  const conversationId = state.dm.conversationId;
  if (!conversationId || !message.id) return;
  const mine = (message.reactions || []).find((reaction) => reaction.emoji === emoji)?.mine;
  try {
    const data = await api(`/dms/${conversationId}/messages/${message.id}/reactions`, {
      method: mine ? "DELETE" : "POST",
      body: { emoji },
      space: "",
    });
    if (state.dm.conversationId !== conversationId) return;
    message.reactions = data.reactions || [];
    const cached = state.dm.cache.get(conversationId);
    const cachedMessage = cached?.find((item) => String(item.id) === String(message.id));
    if (cachedMessage) cachedMessage.reactions = message.reactions;
    renderDmThread();
  } catch (error) {
    toast(error.message || "Couldn't update that reaction.");
  }
}

async function deleteDmMessage(message, scope) {
  const conversationId = state.dm.conversationId;
  if (!conversationId || !message.id) return;
  const label = scope === "me" ? "Hide this message for you?" : "Delete this message for everyone?";
  if (!window.confirm(label)) return;
  try {
    await api(`/dms/${conversationId}/messages/${message.id}`, {
      method: "DELETE",
      body: { scope },
      space: "",
    });
    state.dm.messages = state.dm.messages.filter((item) => String(item.id) !== String(message.id));
    state.dm.pending = state.dm.pending.filter((item) => String(item.id) !== String(message.id));
    state.dm.cache.set(conversationId, state.dm.messages);
    renderDmThread();
    refreshDmConversations();
    toast(scope === "me" ? "Message hidden." : "Message deleted.");
  } catch (error) {
    toast(error.message || "Couldn't delete that message.");
  }
}

function dmEditBox(message) {
  const box = document.createElement("div");
  box.className = "msg__edit";

  const input = document.createElement("textarea");
  input.className = "msg__edit-input";
  input.rows = 2;
  input.value = message.body || "";
  input.maxLength = 4000;

  const actions = document.createElement("div");
  actions.className = "msg__edit-actions";

  const cancel = button("Cancel", "btn btn--ghost btn--small", () => {
    state.dm.editingId = null;
    renderDmThread();
  });

  const save = button("Save", "btn btn--primary btn--small", async () => {
    const conversationId = state.dm.conversationId;
    if (!conversationId || !message.id) return;
    const body = input.value.trim();
    if (!body && !message.media?.length) {
      toast("Message can't be empty.");
      return;
    }
    save.disabled = true;
    try {
      const data = await api(`/dms/${conversationId}/messages/${message.id}`, {
        method: "PATCH",
        body: { body },
        space: "",
      });
      if (state.dm.conversationId !== conversationId) return;
      const idx = state.dm.messages.findIndex((item) => String(item.id) === String(message.id));
      if (idx !== -1) state.dm.messages[idx] = data.message;
      const cached = state.dm.cache.get(conversationId);
      if (cached) {
        const cIdx = cached.findIndex((item) => String(item.id) === String(message.id));
        if (cIdx !== -1) cached[cIdx] = data.message;
      }
      state.dm.editingId = null;
      renderDmThread();
      refreshDmConversations();
    } catch (error) {
      save.disabled = false;
      if (error.status === 401) handleLostAccess();
      else toast(error.message || "Couldn't edit that message.");
    }
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      save.click();
    }
    if (event.key === "Escape") cancel.click();
  });

  actions.append(save, cancel);
  box.append(input, actions);
  setTimeout(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, 0);

  return box;
}

function openDmMessageMenu(message, x, y) {
  const items = [
    { icon: "↩", label: "Reply", onClick: () => startDmReply(message) },
    {
      icon: "⧉",
      label: "Copy text",
      onClick: () => copyText(message.body || message.media?.[0]?.name || "", "message"),
    },
  ];
  if (!message._pending && state.dm.conversationId) {
    items.push({
      icon: "🔖",
      label: "Save message",
      onClick: () =>
        saveMessageFromUi({
          sourceKind: "dm",
          conversationId: state.dm.conversationId,
          messageId: message.id,
        }),
    });
    items.push({
      icon: "⏰",
      label: "Remind me",
      onClick: () =>
        openCreateReminderDialog({
          sourceKind: "dm",
          conversationId: state.dm.conversationId,
          messageId: message.id,
          preview: message.body || message.media?.[0]?.name || "Attachment",
        }),
    });
  }
  if (message.mine && !message._pending) {
    items.push({
      icon: "✎",
      label: "Edit",
      onClick: () => {
        state.dm.editingId = message.id;
        renderDmThread();
      },
    });
  }
  if (message.mine) {
    items.push({
      icon: "🗑",
      label: "Delete for everyone",
      danger: true,
      onClick: () => deleteDmMessage(message, "all"),
    });
  }
  items.push({
    icon: "🙈",
    label: "Delete for me",
    danger: true,
    onClick: () => deleteDmMessage(message, "me"),
  });
  showMenu(x, y, items, { message, onReact: toggleDmReaction });
}

function dmMessagesForView() {
  const confirmed = [...state.dm.messages].sort(
    (a, b) => (Number(a.id) || 0) - (Number(b.id) || 0),
  );
  const pending = [...state.dm.pending].sort(
    (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
  );
  return [...confirmed, ...pending];
}

function dmMessageRow(message, previous) {
  const mine = Boolean(message.mine);
  const row = document.createElement("div");
  row.className = `dm-msg${mine ? " dm-msg--mine" : ""}`;
  row.dataset.messageId = String(message.id);
  if (message._pending) row.classList.add("dm-msg--pending");
  if (message.pendingStatus === "failed") row.classList.add("dm-msg--failed");
  if (previous && previous.senderAccountId === message.senderAccountId && message.createdAt - previous.createdAt < 5 * 60 * 1000) {
    row.classList.add("dm-msg--cont");
  }

  const avatar = avatarEl(message.senderName, mine ? "#8b7cff" : "#4fe3c1", message.senderAvatar);
  avatar.classList.add("dm-msg__avatar");
  avatar.title = `View ${message.senderName}'s profile`;
  avatar.addEventListener("click", () => openProfile(message.senderAccountId));

  const content = document.createElement("div");
  content.className = "dm-msg__content";

  if (!row.classList.contains("dm-msg--cont")) {
    const head = document.createElement("div");
    head.className = "dm-msg__head";
    const name = document.createElement("button");
    name.type = "button";
    name.className = "dm-msg__name";
    name.textContent = mine ? "You" : message.senderName;
    name.addEventListener("click", () => openProfile(message.senderAccountId));
    const time = document.createElement("span");
    time.className = "dm-msg__time";
    time.textContent = timeLabel(message.createdAt);
    time.title = new Date(message.createdAt).toLocaleString();
    head.append(name, time);
    if (message.editedAt) {
      const edited = document.createElement("span");
      edited.className = "msg__edited";
      edited.textContent = "edited";
      edited.title = `Edited ${new Date(message.editedAt).toLocaleString()}`;
      head.append(edited);
    }
    content.append(head);
  }

  if (message.replyTo) {
    const parent = state.dm.messages.find((item) => String(item.id) === String(message.replyTo));
    const quote = document.createElement("button");
    quote.type = "button";
    quote.className = "dm-msg__reply";
    quote.title = "Jump to the original message";
    const qname = document.createElement("strong");
    qname.textContent = parent ? (parent.mine ? "You" : parent.senderName) : "Message";
    const qbody = document.createElement("span");
    qbody.textContent = parent ? (parent.body || parent.media?.[0]?.name || "Attachment") : "Original message unavailable";
    quote.append(qname, qbody);
    quote.addEventListener("click", () => {
      const target = els.dmMessages?.querySelector(`[data-message-id="${message.replyTo}"]`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    content.append(quote);
  }

  const isEditing = !message._pending && String(state.dm.editingId) === String(message.id);

  if (isEditing) {
    content.append(dmEditBox(message));
  } else if (message.body) {
    const body = document.createElement("div");
    body.className = "dm-msg__body";
    linkifyInto(body, message.body);
    content.append(body);
  }
  if (!isEditing && row.classList.contains("dm-msg--cont") && message.editedAt) {
    const editedNote = document.createElement("div");
    editedNote.className = "dm-msg__edited";
    editedNote.textContent = "edited";
    editedNote.title = `Edited ${new Date(message.editedAt).toLocaleString()}`;
    content.append(editedNote);
  }
  if (message.media?.length) content.append(mediaBlock(message.media));

  const reactions = dmReactionRow(message);
  if (reactions) content.append(reactions);

  if (message._pending) {
    const status = document.createElement("div");
    status.className = "dm-msg__status";
    if (message.pendingStatus === "failed") {
      status.textContent = "Not sent. ";
      const retry = button("Retry", "dm-msg__retry", () => retryDm(message));
      status.append(retry);
    } else {
      status.textContent = "Sending…";
    }
    content.append(status);
  }

  row.append(avatar, content);

  if (!isEditing) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "dm-msg__more";
    more.textContent = "⋯";
    more.title = "Message actions";
    more.setAttribute("aria-label", "Message actions");
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      const rect = more.getBoundingClientRect();
      openDmMessageMenu(message, rect.left + rect.width / 2, rect.bottom + 4);
    });
    row.append(more);
  }

  attachLongPress(row, (x, y) => openDmMessageMenu(message, x, y));

  return row;
}

function dmHistoryBanner() {
  if (state.dm.loadingOlder) {
    const el = document.createElement("div");
    el.id = "dm-history-banner";
    el.className = "dm-history-banner dm-history-banner--loading";
    el.textContent = "Loading older messages…";
    return el;
  }
  if (state.dm.hasMore) {
    const btn = document.createElement("button");
    btn.id = "dm-history-banner";
    btn.type = "button";
    btn.className = "dm-history-banner dm-history-banner--btn";
    btn.textContent = "Load older messages";
    btn.addEventListener("click", () => loadOlderDmMessages());
    return btn;
  }
  if (state.dm.messages.length > 0) {
    const start = document.createElement("div");
    start.id = "dm-history-banner";
    start.className = "dm-history-banner dm-history-banner--start";
    start.textContent = "Beginning of your conversation";
    return start;
  }
  return null;
}

function renderDmThread(options = {}) {
  if (!els.dmMessages) return;
  const distance = els.dmMessages.scrollHeight - els.dmMessages.scrollTop - els.dmMessages.clientHeight;
  const nearBottom = !options.anchorPrepend && distance < 220;
  const saved = els.dmMessages.scrollTop;
  const fragment = document.createDocumentFragment();
  const banner = dmHistoryBanner();
  if (banner) fragment.append(banner);
  let previous = null;

  for (const message of dmMessagesForView()) {
    if (!previous || dayKey(previous.createdAt) !== dayKey(message.createdAt)) {
      const day = document.createElement("div");
      day.className = "dm-day";
      day.textContent = dayLabel(message.createdAt);
      fragment.append(day);
      previous = null;
    }
    fragment.append(dmMessageRow(message, previous));
    previous = message;
  }

  if (!state.dm.messages.length && !state.dm.pending.length) {
    const empty = document.createElement("div");
    empty.className = "dm-thread__empty";
    empty.innerHTML = `<strong>No messages yet</strong><span>Say hello to ${escapeHtml(state.dm.other?.displayName || "your friend")}.</span>`;
    fragment.append(empty);
  }

  els.dmMessages.replaceChildren(fragment);
  if (options.anchorPrepend) {
    const delta = els.dmMessages.scrollHeight - options.anchorPrepend.prevScrollHeight;
    els.dmMessages.scrollTop = Math.max(0, options.anchorPrepend.prevScrollTop + delta);
  } else if (options.scrollToBottom || nearBottom) {
    els.dmMessages.scrollTop = els.dmMessages.scrollHeight;
    if (options.scrollToBottom) {
      state.pinDmBottomUntil = Date.now() + 1500;
      requestAnimationFrame(() => { if (els.dmMessages) els.dmMessages.scrollTop = els.dmMessages.scrollHeight; });
    }
    document.getElementById("dm-new-msgs-btn")?.classList.add("is-hidden");
  } else {
    els.dmMessages.scrollTop = saved;
    if (options.hasNewIncoming) {
      document.getElementById("dm-new-msgs-btn")?.classList.remove("is-hidden");
    }
  }
}

function mergeDmMessages(messages, { notify = true } = {}) {
  if (!Array.isArray(messages) || !messages.length) return false;
  const byId = new Map(state.dm.messages.map((message) => [String(message.id), message]));
  for (const message of messages) {
    byId.set(String(message.id), message);
    if (notify) notifyFriendMessage(message, state.dm.conversationId, state.dm.other?.id);
    if (message.clientId) {
      state.dm.pending = state.dm.pending.filter((pending) => pending.clientId !== message.clientId);
    }
  }
  state.dm.messages = [...byId.values()].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0) || (a.createdAt || 0) - (b.createdAt || 0));
  const maxId = state.dm.messages.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
  state.dm.lastId = Math.max(state.dm.lastId, maxId);
  return true;
}

async function loadDmInitial() {
  if (!state.dm.conversationId || state.dm.anchored) return;
  const conversationId = state.dm.conversationId;
  state.dm.loading = true;
  try {
    const data = await api(`/dms/${conversationId}/messages`, { space: "" });
    if (state.dm.conversationId !== conversationId) return;
    const fresh = Array.isArray(data.messages) ? data.messages : [];
    const existing = state.dm.messages || [];
    const freshMinId = fresh.length ? Math.min(...fresh.map((m) => Number(m.id) || Infinity)) : Infinity;
    const hadOlderHistory = existing.some((m) => Number(m.id) > 0 && Number(m.id) < freshMinId);
    if (hadOlderHistory && Number.isFinite(freshMinId)) {
      const olderKept = existing.filter((m) => Number(m.id) > 0 && Number(m.id) < freshMinId);
      const merged = new Map(olderKept.map((m) => [String(m.id), m]));
      for (const m of fresh) merged.set(String(m.id), m);
      state.dm.messages = [...merged.values()].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0) || (a.createdAt || 0) - (b.createdAt || 0));
    } else {
      state.dm.messages = fresh;
      state.dm.hasMore = Boolean(data.hasMore);
      state.dm.hasMoreMap.set(conversationId, state.dm.hasMore);
    }
    state.dm.lastId = state.dm.messages.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
    state.dm.cache.set(conversationId, state.dm.messages);
    renderDmThread({ scrollToBottom: !existing.length });
  } catch (error) {
    if (error.status === 401) handleLostAccess();
  } finally {
    if (state.dm.conversationId === conversationId) state.dm.loading = false;
  }
}

async function loadOlderDmMessages() {
  const conversationId = state.dm.conversationId;
  if (!conversationId || state.dm.loadingOlder || !state.dm.hasMore) return;
  const oldestId = (state.dm.messages || []).reduce((min, m) => {
    const id = Number(m.id) || 0;
    return id > 0 && (min === 0 || id < min) ? id : min;
  }, 0);
  if (!oldestId) {
    state.dm.hasMore = false;
    state.dm.hasMoreMap.set(conversationId, false);
    return;
  }
  state.dm.loadingOlder = true;
  const curBanner = document.getElementById("dm-history-banner");
  if (curBanner) {
    curBanner.textContent = "Loading older messages…";
    curBanner.className = "dm-history-banner dm-history-banner--loading";
  }
  try {
    const data = await api(`/dms/${conversationId}/messages?before=${encodeURIComponent(oldestId)}`, { space: "" });
    if (state.dm.conversationId !== conversationId) return;
    const older = Array.isArray(data.messages) ? data.messages : [];
    const prevScrollHeight = els.dmMessages?.scrollHeight || 0;
    const prevScrollTop = els.dmMessages?.scrollTop || 0;
    mergeDmMessages(older, { notify: false });
    state.dm.hasMore = Boolean(data.hasMore) && older.length > 0;
    state.dm.hasMoreMap.set(conversationId, state.dm.hasMore);
    state.dm.cache.set(conversationId, state.dm.messages);
    state.dm.loadingOlder = false;
    renderDmThread({ anchorPrepend: { prevScrollHeight, prevScrollTop } });
  } catch (error) {
    if (state.dm.conversationId === conversationId) {
      state.dm.loadingOlder = false;
      renderDmThread();
    }
    if (error.status === 401) handleLostAccess();
  }
}

els.dmMessages?.addEventListener("scroll", () => {
  if (els.dmMessages.scrollTop <= 120 && state.dm.hasMore && !state.dm.loadingOlder && !state.dm.loading) {
    loadOlderDmMessages();
  }
});

function mountDmConversation(conversationId, other, messages) {
  const changed = state.dm.conversationId !== conversationId;
  state.dm.conversationId = conversationId;
  state.dm.other = other;
  state.dm.messages = messages;
  state.dm.loadingOlder = false;
  state.dm.anchored = false;
  els.dmJumpLatestBar?.classList.add("is-hidden");
  renderTypingBar();
  state.dm.hasMore = Boolean(state.dm.hasMoreMap.get(conversationId));
  state.dm.lastId = messages.reduce((max, message) => Math.max(max, Number(message.id) || 0), 0);
  document.querySelectorAll("dialog[open]").forEach((dialog) => {
    if (dialog !== els.imageViewer) dialog.close();
  });
  els.app.classList.add("app--dm");
  els.dmView?.classList.remove("is-hidden");
  els.dmEmpty?.classList.add("is-hidden");
  els.dmThread?.classList.remove("is-hidden");
  renderDmHeader();
  renderDmThread({ scrollToBottom: changed });
  renderDmReply();
  restoreDmDraft(conversationId);
  renderDmSidebar();
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
  els.dmInput?.focus();
}

async function openDm(accountId) {
  if (!accountId) return;
  const seq = (state.dm.requestSeq += 1);
  rememberLocation("dm", accountId, "Direct message");
  saveDmDraft();

  /* Existing conversations render from cache before the network answers. */
  const known = dmConversationFor(accountId);
  const knownId = known?.id || null;
  if (knownId) {
    const changed = state.dm.conversationId !== knownId;
    if (changed) {
      stopDmStream();
      stopDmPolling();
      for (const item of state.dm.pendingMedia || []) {
        if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
      }
      state.dm.pending = [];
      state.dm.pendingMedia = [];
      state.dm.replyTo = null;
      state.dm.editingId = null;
      mountDmConversation(knownId, known.other, state.dm.cache.get(knownId) || []);
    } else {
      state.dm.other = known.other || state.dm.other;
      renderDmHeader();
    }
    renderDmSidebar();
  }

  try {
    const data = await api("/dms", { method: "POST", body: { accountId }, space: "" });
    if (seq !== state.dm.requestSeq) return;
    if (data.requested) {
      toast("Message request sent. You can chat once they accept.");
      await refreshDmConversations();
      return;
    }
    const conversationId = data.conversationId;
    const changed = state.dm.conversationId !== conversationId;
    if (changed) {
      stopDmStream();
      stopDmPolling();
      for (const item of state.dm.pendingMedia || []) {
        if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
      }
      state.dm.pending = [];
      state.dm.pendingMedia = [];
      state.dm.replyTo = null;
      state.dm.editingId = null;
    }
    const cached = state.dm.cache.get(conversationId);
    mountDmConversation(
      conversationId,
      data.other || known?.other || { id: accountId, displayName: "Cove user", username: null, avatarUrl: null, status: "offline" },
      changed ? (cached || []) : state.dm.messages,
    );
    if (known && Number(known.unread) > 0) {
      known.unread = 0;
      renderDmSidebar();
    }
    api(`/dms/${conversationId}/read`, { method: "POST", space: "" })
      .then(() => { if (!known) refreshDmConversations(); })
      .catch(() => undefined);
    await loadDmInitial();
    if (seq !== state.dm.requestSeq) return;
    startDmStream();
    startDmPolling();
  } catch (error) {
    if (seq !== state.dm.requestSeq) return;
    if (error.status === 401) handleLostAccess();
    else toast(error.message || "Couldn't open that conversation.");
  }
}

function stopDmStream() {
  if (state.dm.streamRetry) clearTimeout(state.dm.streamRetry);
  state.dm.streamRetry = null;
  if (state.dm.streamController) {
    try { state.dm.streamController.abort(); } catch {}
    state.dm.streamController = null;
  }
}

function stopDmPolling() {
  if (state.dm.pollTimer) clearInterval(state.dm.pollTimer);
  state.dm.pollTimer = null;
}

function startDmPolling() {
  stopDmPolling();
  // Fallback only: the stream normally delivers in well under a second.
  state.dm.pollTimer = setInterval(() => {
    if (state.dm.conversationId && document.visibilityState === "visible") {
      loadDmInitial().catch(() => undefined);
      refreshDmConversations();
    }
  }, 20000);
}

async function startDmStream() {
  if (!state.dm.conversationId) return;
  stopDmStream();
  const conversationId = state.dm.conversationId;
  const controller = new AbortController();
  state.dm.streamController = controller;
  const after = Math.max(1, state.dm.lastId);

  (async () => {
    try {
      const token = await currentToken();
      const response = await fetch(
        `/api/dms/events?conversation=${conversationId}&after=${after}&device=${encodeURIComponent(coveDeviceId())}`,
        { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: controller.signal, credentials: "same-origin" },
      );
      if (response.status === 401) {
        const fresh = await refreshSession();
        if (!fresh) {
          handleLostAccess();
          return;
        }
        throw new Error("dm stream auth refreshed");
      }
      if (!response.ok || !response.body) throw new Error(`dm stream ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line) continue;
          try {
            const event = JSON.parse(line);
            if (event.type === "typing" && Number(event.targetId) === Number(conversationId)) {
              applyTypingSnapshot("dm", String(conversationId), event.typists || []);
              continue;
            }
            if (event.type === "dm_event" && event.conversationId === state.dm.conversationId) {
              applyRealtimeMessage({
                kind: event.event?.kind,
                conversationId: event.conversationId,
                messageId: event.event?.messageId,
                reactions: event.event?.payload?.reactions,
                body: event.event?.payload?.body,
                editedAt: event.event?.payload?.editedAt,
              });
              continue;
            }
            if (event.type !== "dm") continue;
            if (event.conversationId === state.dm.conversationId && event.messages?.length) {
              const changed = mergeDmMessages(event.messages);
              if (changed) {
                renderDmThread();
                scheduleDmListRefresh();
                api(`/dms/${conversationId}/read`, { method: "POST", space: "" }).catch(() => undefined);
              }
            }
          } catch {}
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("dm stream failed", error);
    } finally {
      if (!controller.signal.aborted && state.dm.conversationId === conversationId) {
        state.dm.streamRetry = setTimeout(() => startDmStream(), 1200);
      }
    }
  })();
}

function autosizeDm() {
  if (!els.dmInput) return;
  els.dmInput.style.height = "auto";
  els.dmInput.style.height = `${Math.min(els.dmInput.scrollHeight, 132)}px`;
}

function renderDmPending() {
  if (!els.dmPending) return;
  els.dmPending.classList.toggle("is-hidden", state.dm.pendingMedia.length === 0);
  els.dmPending.replaceChildren();
  for (const item of state.dm.pendingMedia) {
    const box = document.createElement("div");
    box.className = "pending__item";
    if (item.kind === "image" || item.kind === "gif") {
      const img = document.createElement("img");
      img.src = item.thumb || item.preview || item.url;
      img.alt = item.name || "attachment";
      box.append(img);
    } else {
      const label = document.createElement("div");
      label.className = "pending__file";
      label.textContent = item.name || "file";
      box.append(label);
    }
    if (item.uploading) {
      const bar = document.createElement("div");
      bar.className = "pending__progress";
      box.append(bar);
    } else if (item.failed) {
      box.classList.add("pending__item--failed");
      const actions = document.createElement("div");
      actions.className = "pending__actions";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "pending__retry";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", () => uploadSingleDmFile(item));
      actions.append(retryBtn);
      box.append(actions);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "pending__remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove attachment");
    remove.addEventListener("click", () => {
      if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
      state.dm.pendingMedia = state.dm.pendingMedia.filter((pending) => pending.uid !== item.uid);
      renderDmPending();
    });
    box.append(remove);
    els.dmPending.append(box);
  }
}

async function uploadSingleDmFile(item) {
  if (!item?.file) return;
  item.uploading = true;
  item.failed = false;
  renderDmPending();
  try {
    const data = await uploadImage("/me/dm-files", item.file);
    Object.assign(item, data.file, { uid: item.uid, thumb: item.thumb });
    item.uploading = false;
    item.failed = false;
  } catch (error) {
    item.uploading = false;
    item.failed = true;
    toast(error.message || "Attachment upload failed.");
  }
  renderDmPending();
}

async function addDmFiles(files) {
  for (const file of [...files].slice(0, 10)) {
    if (file.size > MAX_FILE_BYTES) {
      toast(`${file.name || "That file"} is over 25 MB.`);
      continue;
    }
    const uid = Math.random().toString(36).slice(2);
    const previewable = file.type.startsWith("image/") || file.type.startsWith("video/");
    const thumb = previewable ? URL.createObjectURL(file) : null;
    const item = {
      uid,
      file,
      kind: file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "file",
      name: file.name || "file",
      type: file.type,
      size: file.size,
      thumb,
      uploading: true,
      failed: false,
    };
    state.dm.pendingMedia.push(item);
    await uploadSingleDmFile(item);
  }
}

function dmTempMessage(body, media, clientId) {
  return {
    id: `temp-${clientId}`,
    clientId,
    _pending: true,
    pendingStatus: "sending",
    senderAccountId: accountId(),
    senderName: state.profile?.displayName || state.profile?.username || "You",
    senderUsername: state.profile?.username || null,
    senderAvatar: state.profile?.avatarUrl || null,
    body,
    media,
    mine: true,
    createdAt: Date.now(),
  };
}

async function sendDm(body, media, existingClientId = null, explicitReplyTo = undefined) {
  const conversationId = state.dm.conversationId;
  if (!conversationId || state.dm.sending) return;
  if (!body && !media.length) return;
  clearOutgoingTyping();
  if (state.dm.pendingMedia.some((item) => item.uploading)) {
    toast("Hold on — still uploading.");
    return;
  }
  if (state.dm.pendingMedia.some((item) => item.failed)) {
    toast("Retry or remove failed attachments first.");
    return;
  }
  const clientId = existingClientId || `dm${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const replyToId = explicitReplyTo !== undefined ? explicitReplyTo : (state.dm.replyTo?.id || null);
  const temp = dmTempMessage(body, media, clientId);
  temp.replyToId = replyToId;
  state.dm.sending = true;
  els.dmSend.disabled = true;
  state.dm.pending.push(temp);
  for (const item of state.dm.pendingMedia || []) {
    if (item.thumb?.startsWith("blob:")) URL.revokeObjectURL(item.thumb);
  }
  state.dm.pendingMedia = [];
  els.dmInput.value = "";
  autosizeDm();
  clearDraft(`dm:${conversationId}`);
  updateDraftClearButtons();
  renderDmPending();
  renderDmThread();
  els.dmMessages.scrollTop = els.dmMessages.scrollHeight;

  try {
    const data = await api(`/dms/${conversationId}/messages`, {
      method: "POST",
      body: { body, media, clientId, replyTo: replyToId },
      space: "",
    });
    state.dm.drafts.delete(conversationId);
    for (const item of media) {
      if (item.kind === "gif") gifPickerDm.noteSent(item);
    }
    clearDmReply();
    if (state.dm.conversationId === conversationId) {
      state.dm.pending = state.dm.pending.filter((message) => message.clientId !== clientId);
      if (data.message) {
        mergeDmMessages([data.message]);
        const known = (state.dmConversations || []).some((c) => Number(c.id) === Number(conversationId));
        upsertDmConversationActivity(conversationId, data.message);
        if (!known) refreshDmConversations();
      } else {
        refreshDmConversations();
      }
      renderDmThread();
    }
  } catch (error) {
    temp.pendingStatus = "failed";
    temp.networkFailed = Boolean(error.isNetwork);
    renderDmThread();
    if (error.status === 401) handleLostAccess();
    else toast(error.message || "Message failed to send.");
  } finally {
    state.dm.sending = false;
    els.dmSend.disabled = false;
  }
}

function retryDm(message) {
  if (!message._pending) return;
  state.dm.pending = state.dm.pending.filter((pending) => pending.clientId !== message.clientId);
  sendDm(message.body, message.media || [], message.clientId, message.replyToId ?? null);
}

els.dmInput?.addEventListener("input", () => {
  autosizeDm();
  saveDmDraft();
  handleComposerTyping(els.dmInput.value);
});
els.dmInput?.addEventListener("blur", () => clearOutgoingTyping());
els.dmInput?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    els.dmComposer.requestSubmit();
  }
});
els.dmComposer?.addEventListener("submit", (event) => {
  event.preventDefault();
  const body = els.dmInput.value.trim();
  const media = state.dm.pendingMedia.filter((item) => !item.uploading).map(mediaForSend);
  sendDm(body, media);
});

els.dmAttach?.addEventListener("click", () => els.dmFileInput?.click());
els.dmFileInput?.addEventListener("change", () => {
  if (els.dmFileInput.files?.length) addDmFiles(els.dmFileInput.files);
  els.dmFileInput.value = "";
});
els.dmEmoji?.addEventListener("click", (event) => {
  event.stopPropagation();
  const open = els.dmEmojiPanel.classList.contains("is-hidden");
  els.dmEmojiPanel.classList.toggle("is-hidden", !open);
  els.dmGifPanel.classList.add("is-hidden");
});
const gifPickerDm = createGifPicker({
  root: els.dmGifPanel,
  platform: "web",
  loadConfig: ({ platform }) =>
    api(`/gif-config?platform=${encodeURIComponent(platform || "web")}`, { space: "" }),
  onPick: (media) => {
    state.dm.pendingMedia.push({
      ...media,
      uid: Math.random().toString(36).slice(2),
      thumb: media.preview || media.url,
    });
    renderDmPending();
    els.dmGifPanel.classList.add("is-hidden");
    els.dmInput.focus();
  },
  onRequestClose: () => els.dmGifPanel.classList.add("is-hidden"),
});

els.dmGif?.addEventListener("click", (event) => {
  event.stopPropagation();
  const open = els.dmGifPanel.classList.contains("is-hidden");
  els.dmGifPanel.classList.toggle("is-hidden", !open);
  els.dmEmojiPanel.classList.add("is-hidden");
  if (open) gifPickerDm.open();
});
for (const emoji of EMOJIS) {
  els.dmEmojiGrid?.append(button(emoji, "", () => {
    const input = els.dmInput;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
    input.focus();
    input.setSelectionRange(start + emoji.length, start + emoji.length);
    autosizeDm();
  }));
}

document.addEventListener("click", (event) => {
  if (els.dmEmojiPanel && !els.dmEmojiPanel.contains(event.target) && event.target !== els.dmEmoji) {
    els.dmEmojiPanel.classList.add("is-hidden");
  }
  if (els.dmGifPanel && !els.dmGifPanel.contains(event.target) && event.target !== els.dmGif) {
    els.dmGifPanel.classList.add("is-hidden");
  }
});

els.dmBack?.addEventListener("click", () => {
  if (PHONE_LAYOUT.matches) setSidebarOpen(true);
  else showDmHome();
});
els.dmReplyCancel?.addEventListener("click", clearDmReply);
els.dmProfileOpen?.addEventListener("click", () => openProfile(state.dm.other?.id));
els.dmInfo?.addEventListener("click", () => openProfile(state.dm.other?.id));
els.navDms?.addEventListener("click", () => {
  if (state.dm.conversationId) {
    els.app.classList.add("app--dm");
    els.dmView?.classList.remove("is-hidden");
    els.dmEmpty?.classList.add("is-hidden");
    els.dmThread?.classList.remove("is-hidden");
  } else {
    showDmHome();
  }
  refreshDmConversations();
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
});

els.newDmBtn?.addEventListener("click", () => {
  if (!els.friendsDialog.open) els.friendsDialog.showModal();
  loadFriends();
  els.friendSearch.focus();
});

els.navSpace?.addEventListener("click", async () => {
  closeDmView();
  await refresh();
  const ml = els.messages;
  if (ml) ml.scrollTop = ml.scrollHeight;
});


/* ------------------------------------------------------ profile card */

function openImage(url, alt = "Image") {
  if (!url || !els.imageViewer) return;
  els.imageViewerImg.src = url;
  els.imageViewerImg.alt = alt;
  if (!els.imageViewer.open) els.imageViewer.showModal();
}

els.imageViewerClose?.addEventListener("click", () => els.imageViewer.close());
els.imageViewer?.addEventListener("click", (event) => {
  if (event.target === els.imageViewer) els.imageViewer.close();
});

function profileDetail(label, value, asLink = false) {
  if (!value) return;
  const safeHref = asLink && /^https?:\/\//i.test(String(value).trim()) ? String(value).trim() : null;
  const row = document.createElement("div");
  row.className = "profile-detail";
  const key = document.createElement("span");
  key.textContent = label;
  const val = safeHref ? document.createElement("a") : document.createElement("span");
  val.textContent = value;
  if (safeHref) {
    val.href = safeHref;
    val.target = "_blank";
    val.rel = "noreferrer noopener";
  }
  row.append(key, val);
  els.profileCardBody.append(row);
}

function memberSince(ts) {
  if (!ts) return "";
  return `Member since ${new Date(ts).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`;
}

function renderProfileCard(profile) {
  if (!profile) return;
  const name = profile.displayName || profile.username || "Cove user";
  els.profileCardName.textContent = name;
  els.profileCardUsername.textContent = profile.username ? `@${profile.username}` : "";
  els.profileCardStatus.textContent = statusLine(profile);
  els.profileCardStatus.classList.toggle("is-online", accountOnline(profile));
  setAvatarImage(els.profileCardAvatar, name, profile.avatarUrl, "#8b7cff");
  els.profileCardBanner.replaceChildren();
  els.profileCardBanner.classList.toggle("has-image", Boolean(profile.bannerUrl));
  if (profile.bannerUrl) {
    const img = document.createElement("img");
    img.src = profile.bannerUrl;
    img.alt = "";
    els.profileCardBanner.append(img);
  }

  els.profileCardBody.replaceChildren();
  if (profile.bio) {
    const bio = document.createElement("p");
    bio.className = "profile-card__bio";
    bio.textContent = profile.bio;
    els.profileCardBody.append(bio);
  }
  profileDetail("Pronouns", profile.pronouns);
  profileDetail("Location", profile.location);
  profileDetail("Interests", profile.interests);
  profileDetail("Website", profile.website, true);
  if (profile.dateOfBirth) profileDetail("Birthday", profile.dateOfBirth);
  else if (profile.birthday) {
    const date = new Date(Date.UTC(profile.birthday.year, profile.birthday.month - 1, 1));
    profileDetail("Birthday", date.toLocaleDateString(undefined, { month: "long", year: "numeric" }));
  }
  profileDetail("Member since", new Date(profile.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" }));

  els.profileCardSpaces.replaceChildren();
  if (profile.mutualSpaces?.length) {
    const title = document.createElement("h3");
    title.textContent = "Mutual spaces";
    els.profileCardSpaces.append(title);
    const list = document.createElement("div");
    list.className = "profile-spaces";
    for (const space of profile.mutualSpaces) {
      const chip = document.createElement("span");
      chip.className = "profile-space";
      if (space.iconUrl) {
        const img = document.createElement("img");
        img.src = space.iconUrl;
        img.alt = "";
        chip.append(img);
      }
      const label = document.createElement("span");
      label.textContent = space.name;
      chip.append(label);
      list.append(chip);
    }
    els.profileCardSpaces.append(list);
  }

  els.profileCardActions.replaceChildren();
  if (profile.isSelf) {
    els.profileCardActions.append(button("Edit profile", "btn btn--primary btn--small", () => {
      els.profileCard.close();
      openSettings("profile");
    }));
    return;
  }
  if (profile.friendStatus !== "blocked") {
    els.profileCardActions.append(button("Message", "btn btn--primary btn--small", () => {
      els.profileCard.close();
      openDm(profile.id);
    }));
  }
  if (profile.friendStatus === "friends") {
    els.profileCardActions.append(button("Remove friend", "btn btn--ghost btn--small btn--danger-ghost", async () => {
      try {
        await api(`/friends/${encodeURIComponent(profile.id)}`, { method: "DELETE", space: "" });
        els.profileCard.close();
        toast("Friend removed.");
        refreshFriends();
        refreshDmConversations();
      } catch (error) { toast(error.message); }
    }));
  } else if (profile.friendStatus === "incoming") {
    els.profileCardActions.append(button("Accept friend request", "btn btn--primary btn--small", async () => {
      try {
        await api(`/friends/requests/${profile.friendRequestId}/accept`, { method: "POST", space: "" });
        els.profileCard.close();
        toast("You're now friends.");
        refreshFriends();
      } catch (error) { toast(error.message); }
    }));
  } else if (profile.friendStatus === "outgoing") {
    const sent = button("Request sent", "btn btn--ghost btn--small", () => undefined);
    sent.disabled = true;
    els.profileCardActions.append(sent);
  } else {
    els.profileCardActions.append(button("Add friend", "btn btn--ghost btn--small", async () => {
      try {
        await api("/friends/request", { method: "POST", body: { accountId: profile.id }, space: "" });
        els.profileCard.close();
        toast("Friend request sent.");
        refreshFriends();
      } catch (error) { toast(error.message); }
    }));
  }
  els.profileCardActions.append(button("More", "btn btn--ghost btn--small", (event) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    openProfileMenu(profile, rect.left, rect.bottom + 4);
  }));
}

async function openProfile(accountId) {
  if (!accountId) {
    toast("This member isn't linked to a Cove account.");
    return;
  }
  state.profileCardId = accountId;
  const cached = state.profileCache.get(accountId);
  if (cached) {
    renderProfileCard(cached);
    if (!els.profileCard.open) els.profileCard.showModal();
  }
  try {
    const data = await api(`/users/${encodeURIComponent(accountId)}/profile`, { space: "" });
    if (state.profileCardId !== accountId) return;
    state.profileCache.set(accountId, data.profile);
    state.profileCardId = accountId;
    renderProfileCard(data.profile);
    if (!els.profileCard.open) els.profileCard.showModal();
  } catch (error) {
    toast(error.message || "Couldn't open that profile.");
  }
}

els.profileCardClose?.addEventListener("click", () => els.profileCard.close());
els.profileCard?.addEventListener("click", (event) => {
  if (event.target === els.profileCard) els.profileCard.close();
});
els.settingsPreviewProfile?.addEventListener("click", () => openProfile(accountId()));

/* ------------------------------------------------ sidebar drawer (phones) */
const PHONE_LAYOUT = window.matchMedia("(max-width: 720px)");

function setSidebarOpen(open) {
  if (!els.sidebar) return;
  const shouldOpen = Boolean(open) && PHONE_LAYOUT.matches;
  els.sidebar.classList.toggle("is-open", shouldOpen);
  els.sidebarBackdrop?.classList.toggle("is-open", shouldOpen);
  els.sidebarBackdrop?.setAttribute("aria-hidden", shouldOpen ? "false" : "true");
  els.sidebarToggle?.setAttribute("aria-expanded", shouldOpen ? "true" : "false");
  els.sidebarToggle?.setAttribute("aria-label", shouldOpen ? "Close menu" : "Open menu");
}

els.sidebarToggle?.addEventListener("click", () => {
  setSidebarOpen(!els.sidebar.classList.contains("is-open"));
});
els.sidebarBackdrop?.addEventListener("click", () => setSidebarOpen(false));

/* Any action inside the drawer closes it so the chat is visible again. */
els.sidebar?.addEventListener("click", (event) => {
  if (event.target.closest("button")) setSidebarOpen(false);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setSidebarOpen(false);
});

PHONE_LAYOUT.addEventListener("change", (event) => {
  if (!event.matches) setSidebarOpen(false);
});

/* ------------------------------------------------ settings */
function selectSettingsTab(tab) {
  if (!els.settingsDialog) return;
  els.settingsDialog.querySelectorAll(".settings-tabs .tab-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.stab === tab);
  });
  els.settingsDialog.querySelectorAll("[data-spane]").forEach((pane) => {
    pane.classList.toggle("is-hidden", pane.dataset.spane !== tab);
  });
}

async function openSettings(tab = "profile") {
  selectSettingsTab(tab);
  renderAccountMenus();
  if (!state.spacePrefs.size) await loadNotificationPrefs();
  renderSpaceNotifSettings();
  els.settingsDialog?.showModal();
  try {
    const data = await api("/me/profile", { space: "", auth: true });
    updateProfileUI(data.profile);
  } catch {}
}

els.profileSettingsBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  openSettings("profile");
});
els.meProfileBtn?.addEventListener("click", () => {
  els.meMenu.classList.add("is-hidden");
  openSettings("profile");
});
els.settingsClose?.addEventListener("click", () => els.settingsDialog.close());
els.settingsDialog?.addEventListener("click", (event) => {
  if (event.target === els.settingsDialog) els.settingsDialog.close();
});
els.settingsDialog?.querySelectorAll(".settings-tabs .tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => selectSettingsTab(btn.dataset.stab));
});

async function patchProfile(body, message = "Saved.") {
  const data = await api("/me/profile", { method: "PATCH", body, space: "" });
  updateProfileUI(data.profile);
  toast(message);
  return data.profile;
}

els.settingsSaveProfile?.addEventListener("click", async () => {
  const username = els.settingsUsername.value.trim();
  if (username) {
    try {
      const check = await api(`/username/check?q=${encodeURIComponent(username)}`, { space: "" });
      if (!check.available && username.toLowerCase() !== (state.profile?.username || "").toLowerCase()) {
        toast("That username is taken.");
        return;
      }
    } catch (error) {
      toast(error.message);
      return;
    }
  }
  try {
    await patchProfile({
      displayName: els.settingsDisplayName.value.trim(),
      bio: els.settingsBio.value.trim(),
      username,
      pronouns: els.settingsPronouns.value.trim(),
      location: els.settingsLocation.value.trim(),
      interests: els.settingsInterests.value.trim(),
      website: els.settingsWebsite.value.trim(),
      dateOfBirth: els.settingsDob.value || "",
      dobExact: els.settingsDobExact.checked,
      showBio: els.settingsShowBio.value,
      showPronouns: els.settingsShowPronouns.value,
      showLocation: els.settingsShowLocation.value,
      showInterests: els.settingsShowInterests.value,
      showWebsite: els.settingsShowWebsite.value,
      showDob: els.settingsShowDob.value,
      showMutualSpaces: els.settingsShowMutual.value,
    });
    refreshFriends();
    refreshDmConversations();
  } catch (err) {
    toast(err.message || "Couldn't save your profile.");
  }
});

els.settingsSavePrivacy?.addEventListener("click", async () => {
  try {
    await patchProfile({
      privacyFriendRequests: els.settingsPrivacyFr.value,
      privacyMessages: els.settingsPrivacyMsg.value,
      onlineVisibility: els.settingsPrivacyOnline.value,
    }, "Privacy saved.");
  } catch (err) {
    toast(err.message || "Couldn't save privacy settings.");
  }
});

els.settingsSaveNotifications?.addEventListener("click", async () => {
  try {
    await patchProfile({
      sound: els.settingsSound.checked,
      dndEnabled: Boolean(els.settingsDndEnabled?.checked),
      dndStart: els.settingsDndStart?.value || "22:00",
      dndEnd: els.settingsDndEnd?.value || "07:00",
      notif: {
        messages: els.settingsNotifMessages.checked,
        requests: els.settingsNotifRequests.checked,
        accepts: els.settingsNotifAccepts.checked,
        unread: els.settingsNotifUnread.checked,
      },
    }, "Notifications saved.");
  } catch (err) {
    toast(err.message || "Couldn't save notifications.");
  }
});

els.settingsSaveAppearance?.addEventListener("click", async () => {
  try {
    applyAppearance({
      layout: els.settingsLayout.value === "compact" ? "compact" : "comfortable",
      theme: els.settingsTheme.value || "dark",
      accent: els.settingsAccent?.value || "violet",
    }, { animate: true });
    await patchProfile({
      layout: els.settingsLayout.value === "compact" ? "compact" : "comfortable",
      theme: els.settingsTheme.value || "dark",
      accent: els.settingsAccent?.value || "violet",
    }, "Appearance saved & synced.");
  } catch (err) {
    toast(err.message || "Couldn't save appearance.");
  }
});

els.settingsPasswordSave?.addEventListener("click", async () => {
  const next = els.settingsPasswordNew.value;
  const again = els.settingsPasswordConfirm.value;
  if (next.length < 6) {
    toast("Your password needs at least 6 characters.");
    return;
  }
  if (next !== again) {
    toast("Those two passwords don't match.");
    return;
  }
  els.settingsPasswordSave.disabled = true;
  try {
    await updatePassword(next);
    els.settingsPasswordNew.value = "";
    els.settingsPasswordConfirm.value = "";
    toast("Password updated.");
  } catch (err) {
    toast(err.message || "Couldn't update your password.");
  } finally {
    els.settingsPasswordSave.disabled = false;
  }
});

els.settingsLogout?.addEventListener("click", () => doLogout());

/* avatar picture ------------------------------------------------------ */
els.settingsAvatarUpload?.addEventListener("click", () => els.avatarFile?.click());
els.avatarFile?.addEventListener("change", async () => {
  const file = els.avatarFile.files?.[0];
  els.avatarFile.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    toast("Choose an image file.");
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    toast("That picture is over 5 MB. Pick a smaller one.");
    return;
  }
  try {
    const data = await uploadImage("/me/avatar", file);
    const url = data.avatarUrl;
    state.profile = { ...(state.profile || {}), avatarUrl: url };
    updateProfileUI(state.profile);
    if (state.user) {
      state.user.avatarUrl = url;
      for (const message of state.messages || []) {
        if (message.user_id === state.user.id) message.avatarUrl = url;
      }
      for (const member of state.members || []) {
        if (member.id === state.user.id) member.avatarUrl = url;
      }
      renderThread();
      renderMembers();
    }
    refreshFriends();
    toast("Profile picture updated.");
  } catch (err) {
    toast(err.message || "Couldn't upload that picture.");
  }
});
els.settingsAvatarRemove?.addEventListener("click", async () => {
  try {
    await api("/me/avatar", { method: "DELETE", space: "" });
    state.profile = { ...(state.profile || {}), avatarUrl: null };
    updateProfileUI(state.profile);
    if (state.user) {
      state.user.avatarUrl = null;
      for (const message of state.messages || []) {
        if (message.user_id === state.user.id) message.avatarUrl = null;
      }
      for (const member of state.members || []) {
        if (member.id === state.user.id) member.avatarUrl = null;
      }
      renderThread();
      renderMembers();
    }
    toast("Profile picture removed.");
  } catch (err) {
    toast(err.message || "Couldn't remove that picture.");
  }
});

/* profile banner ------------------------------------------------------ */
els.settingsBannerUpload?.addEventListener("click", () => els.bannerFile?.click());
els.bannerFile?.addEventListener("change", async () => {
  const file = els.bannerFile.files?.[0];
  els.bannerFile.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    toast("Choose an image file.");
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    toast("That banner is over 5 MB. Pick a smaller one.");
    return;
  }
  try {
    const data = await uploadImage("/me/banner", file);
    state.profile = { ...(state.profile || {}), bannerUrl: data.bannerUrl };
    updateProfileUI(state.profile);
    toast("Profile banner updated.");
  } catch (error) {
    toast(error.message || "Couldn't upload that banner.");
  }
});
els.settingsBannerRemove?.addEventListener("click", async () => {
  try {
    await api("/me/banner", { method: "DELETE", space: "" });
    state.profile = { ...(state.profile || {}), bannerUrl: null };
    updateProfileUI(state.profile);
    toast("Profile banner removed.");
  } catch (error) {
    toast(error.message || "Couldn't remove that banner.");
  }
});

/* space picture ------------------------------------------------------- */

function spacePictureError(message) {
  if (!els.spacePictureError) return;
  els.spacePictureError.textContent = message || "";
  els.spacePictureError.hidden = !message;
}

function paintSpacePicturePreview(name, url) {
  if (!els.spacePicturePreview) return;
  els.spacePicturePreview.replaceChildren(
    spaceAvatarEl(name || "Space", url, "space-avatar--preview"),
  );
}

function releaseSpacePreview() {
  const preview = state.iconPreview;
  if (preview?.objectUrl) URL.revokeObjectURL(preview.objectUrl);
}

function openSpacePictureDialog(space) {
  if (!space?.id || !els.spacePictureDialog) return;
  closeMenu();
  releaseSpacePreview();
  state.iconTarget = space.id;
  state.iconTargetName = space.name || space.id;
  state.iconPreview = {
    slug: space.id,
    name: space.name || space.id,
    originalUrl: space.iconUrl || null,
    blob: null,
    objectUrl: "",
  };
  if (els.spacePictureName) {
    els.spacePictureName.textContent = `Members of ${space.name || space.id} see this picture everywhere.`;
  }
  if (els.spacePictureHint) {
    els.spacePictureHint.textContent =
      "PNG, JPG or WebP up to 10 MB. Cove crops it to a square 512 × 512 picture.";
  }
  paintSpacePicturePreview(space.name || space.id, space.iconUrl);
  spacePictureError("");
  if (els.spacePictureSave) els.spacePictureSave.disabled = true;
  if (els.spacePictureRemove) {
    els.spacePictureRemove.hidden = !space.iconUrl;
    els.spacePictureRemove.disabled = false;
  }
  els.spacePictureDialog.showModal();
  setTimeout(() => els.spacePictureChoose?.focus(), 0);
}

function closeSpacePictureDialog() {
  releaseSpacePreview();
  state.iconPreview = null;
  state.iconTarget = null;
  state.iconTargetName = "";
  if (els.spacePictureDialog?.open) els.spacePictureDialog.close();
}

/** Center-crops and resizes in the browser, so every upload is a 512px square. */
async function prepareSpaceIcon(file) {
  let type = String(file.type || "").toLowerCase();
  if (type === "image/jpg") type = "image/jpeg";
  if (!type) {
    const ext = String(file.name || "").split(".").pop().toLowerCase();
    type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "";
  }
  if (!["image/png", "image/jpeg", "image/webp"].includes(type)) {
    throw new Error("Choose a PNG, JPG or WebP picture.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("That picture is over 10 MB. Pick a smaller one.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("That file isn't a readable picture."));
      img.src = objectUrl;
    });
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) throw new Error("That file isn't a readable picture.");
    const side = Math.min(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser can't prepare that picture.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      Math.max(0, (width - side) / 2),
      Math.max(0, (height - side) / 2),
      side,
      side,
      0,
      0,
      512,
      512,
    );
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("This browser can't prepare that picture.");
    if (blob.size > 5 * 1024 * 1024) throw new Error("That picture is still over 5 MB after cropping.");
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

els.spaceIconFile?.addEventListener("change", async () => {
  const file = els.spaceIconFile.files?.[0];
  els.spaceIconFile.value = "";
  if (!file || !state.iconPreview) return;
  spacePictureError("");
  if (els.spacePictureHint) els.spacePictureHint.textContent = "Preparing your picture…";
  try {
    const blob = await prepareSpaceIcon(file);
    releaseSpacePreview();
    state.iconPreview.blob = blob;
    state.iconPreview.objectUrl = URL.createObjectURL(blob);
    paintSpacePicturePreview(state.iconPreview.name, state.iconPreview.objectUrl);
    if (els.spacePictureSave) els.spacePictureSave.disabled = false;
    if (els.spacePictureRemove) els.spacePictureRemove.hidden = true;
    if (els.spacePictureHint) {
      els.spacePictureHint.textContent = "Preview — PNG, 512 × 512. Save to publish it to every member.";
    }
  } catch (error) {
    if (els.spacePictureHint) {
      els.spacePictureHint.textContent =
        "PNG, JPG or WebP up to 10 MB. Cove crops it to a square 512 × 512 picture.";
    }
    spacePictureError(error.message || "Couldn't prepare that picture.");
  }
});

els.spacePictureChoose?.addEventListener("click", () => els.spaceIconFile?.click());
els.spacePictureCancel?.addEventListener("click", closeSpacePictureDialog);
els.spacePictureClose?.addEventListener("click", closeSpacePictureDialog);
els.spacePictureDialog?.addEventListener("close", () => {
  releaseSpacePreview();
  state.iconPreview = null;
});

els.spacePictureSave?.addEventListener("click", async () => {
  const preview = state.iconPreview;
  if (!preview?.blob) return;
  els.spacePictureSave.disabled = true;
  spacePictureError("");
  if (els.spacePictureHint) els.spacePictureHint.textContent = "Uploading…";
  try {
    const data = await uploadImage(`/spaces/${preview.slug}/icon`, preview.blob);
    updateSpaceIcon(preview.slug, data.iconUrl);
    closeSpacePictureDialog();
    toast("Space picture updated.");
  } catch (error) {
    els.spacePictureSave.disabled = false;
    if (els.spacePictureHint) els.spacePictureHint.textContent = "The picture wasn't saved.";
    spacePictureError(error.message || "Couldn't upload that picture.");
  }
});

els.spacePictureRemove?.addEventListener("click", async () => {
  const preview = state.iconPreview;
  if (!preview?.originalUrl) return;
  if (!window.confirm(`Remove the picture for “${preview.name}”? Every member will see the default placeholder.`)) {
    return;
  }
  spacePictureError("");
  if (els.spacePictureRemove) els.spacePictureRemove.disabled = true;
  try {
    await api(`/spaces/${preview.slug}/icon`, { method: "DELETE", space: "" });
    updateSpaceIcon(preview.slug, null);
    closeSpacePictureDialog();
    toast("Space picture removed.");
  } catch (error) {
    if (els.spacePictureRemove) els.spacePictureRemove.disabled = false;
    spacePictureError(error.message || "Couldn't remove that picture.");
  }
});

/* sidebar spaces */

/** Every space this account created or joined, without repeats. */
function sidebarSpaces() {
  const seen = new Set();
  return (state.spaces || []).filter((space) => {
    if (!space?.id || seen.has(space.id)) return false;
    seen.add(space.id);
    return true;
  });
}

async function reorderPinnedSpaces(source, target) {
  const pinned = sidebarSpaces()
    .filter((space) => space.pinned)
    .sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
  const from = pinned.findIndex((space) => space.id === source);
  const to = pinned.findIndex((space) => space.id === target);
  if (from < 0 || to < 0) return;
  const [moved] = pinned.splice(from, 1);
  pinned.splice(to, 0, moved);
  const positions = new Map(pinned.map((space, index) => [space.id, index]));
  for (const space of state.spaces || []) {
    if (positions.has(space.id)) space.position = positions.get(space.id);
  }
  renderSidebarSpaces();
  try {
    await api("/spaces/pins/order", {
      method: "POST",
      body: { order: pinned.map((space) => space.id) },
      space: "",
    });
  } catch (error) {
    toast(error.message);
    loadSidebarSpaces();
  }
}

function renderSidebarSpaces() {
  const list = els.spaceList;
  if (!list) return;
  list.replaceChildren();

  const spaces = sidebarSpaces().slice().sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      || Number(a.position || 0) - Number(b.position || 0),
  );

  if (!spaces.length) {
    const empty = document.createElement("p");
    empty.className = "sidebar__empty";
    empty.textContent = state.spacesLoaded ? "No spaces yet" : "Loading spaces…";
    list.append(empty);
    return;
  }

  for (const space of spaces) {
    const btn = document.createElement("button");
    btn.type = "button";
    const active = space.id === state.slug;
    btn.className = `sidebar__item${active ? " sidebar__item--active" : ""}`;
    btn.title = space.name || space.id;
    if (active) btn.setAttribute("aria-current", "page");

    const icon = spaceAvatarEl(space.name || space.id, space.iconUrl, "space-avatar--sm");

    const label = document.createElement("span");
    label.className = "sidebar__space-name";
    label.textContent = space.name || space.id;

    btn.append(icon, label);
    if (space.pinned) {
      btn.draggable = true;
      btn.addEventListener("dragstart", (event) => {
        event.dataTransfer.setData("text/cove-space", space.id);
        event.dataTransfer.effectAllowed = "move";
      });
      btn.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      });
      btn.addEventListener("drop", (event) => {
        event.preventDefault();
        const source = event.dataTransfer.getData("text/cove-space");
        if (!source || source === space.id) return;
        reorderPinnedSpaces(source, space.id);
      });
    }
    if (Number(space.unread) > 0 && spacePref(space.id).badge) {
      const badge = document.createElement("span");
      badge.className = "sidebar__badge";
      badge.textContent = Number(space.unread) > 9 ? "9+" : String(space.unread);
      badge.title = `${space.unread} unread`;
      btn.append(badge);
    }
    const more = document.createElement("span");
    more.className = "sidebar__space-more";
    more.textContent = "⋯";
    more.title = `Options for ${space.name || space.id}`;
    more.setAttribute("role", "button");
    more.tabIndex = 0;
    const openMenu = (x, y) => openSpaceMenu(space, x, y);
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      const rect = more.getBoundingClientRect();
      openMenu(rect.left, rect.bottom + 4);
    });
    more.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      const rect = more.getBoundingClientRect();
      openMenu(rect.left, rect.bottom + 4);
    });
    btn.append(more);
    btn.addEventListener("click", () => {
      /* SPA navigation: no full reload, and it also closes an open DM. */
      if (!space.id) return;
      if (space.id === state.slug) {
        closeDmView();
        els.app.classList.remove("app--dm");
        return;
      }
      switchSpace(space);
    });
    btn.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openMenu(event.clientX, event.clientY);
    });
    attachLongPress(btn, (x, y) => openMenu(x, y));
    list.append(btn);
  }
}

function renderSpaceIcon() {
  if (!els.spaceIcon) return;
  els.spaceIcon.replaceChildren();
  els.spaceIcon.classList.remove("is-hidden");
  const iconUrl = state.space?.iconUrl || "";
  els.spaceIcon.append(
    spaceAvatarEl(state.space?.name || state.space?.id || "Space", iconUrl, "space-avatar--top"),
  );
  els.spaceIcon.classList.toggle("is-clickable", Boolean(iconUrl));
  els.spaceIcon.title = iconUrl ? "View space picture" : "";
  els.spaceIcon.onclick = iconUrl
    ? () => openImage(iconUrl, `${state.space?.name || "Space"} picture`)
    : null;
}

async function loadSidebarSpaces() {
  try {
    const data = await api("/spaces/mine", { space: "" });
    state.spaces = Array.isArray(data.spaces) ? data.spaces : [];
    state.spacesLoaded = true;
    renderAccountMenus();
  } catch {
    /* Keep whatever was already listed if the lookup fails. */
  }
  renderSidebarSpaces();
}

els.newSpaceBtn?.addEventListener("click", () => showHome());

/* profile btn */
els.profileBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  renderAccountMenus();
  els.meMenu?.classList.toggle("is-hidden");
});

/* the topbar avatar menu lists saved accounts too */
els.meBtn?.addEventListener("click", () => renderAccountMenus(), true);

/* ------------------------------------------- temporary conversations (web) */

function formatTempCountdown(ms) {
  const left = Math.max(0, Number(ms) || 0);
  if (!left) return "Expired";
  const totalMins = Math.ceil(left / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return `${days}d ${remH}h left`;
  }
  if (hours > 0) return `${hours}h ${mins}m left`;
  return `${mins}m left`;
}

function renderTempConvUi() {
  const list = state.tempConvs || [];
  if (els.tempConvBtn) {
    els.tempConvBtn.textContent = list.length
      ? `Temporary Conversation (${list.length})`
      : "Temporary Conversation";
  }
  if (els.tempConvBar) {
    els.tempConvBar.replaceChildren();
    if (!list.length) {
      els.tempConvBar.classList.add("is-hidden");
    } else {
      els.tempConvBar.classList.remove("is-hidden");
      const label = document.createElement("span");
      label.className = "temp-bar__label";
      label.textContent = "Temporary:";
      els.tempConvBar.append(label);
      for (const conv of list) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `temp-chip${state.activeTempConv?.id === conv.id ? " is-active" : ""}`;
        const name = document.createElement("span");
        name.textContent = conv.name;
        const timer = document.createElement("span");
        timer.className = "temp-chip__timer";
        timer.textContent = formatTempCountdown(conv.expiresAt - Date.now());
        chip.append(name, timer);
        chip.addEventListener("click", () => {
          if (state.activeTempConv?.id === conv.id) closeTempConversationView();
          else openTempConversation(conv);
        });
        els.tempConvBar.append(chip);
      }
    }
  }
  const active = state.activeTempConv;
  if (els.tempRoomBanner) {
    if (!active) {
      els.tempRoomBanner.classList.add("is-hidden");
    } else {
      els.tempRoomBanner.classList.remove("is-hidden");
      els.tempRoomName.textContent = active.name;
      els.tempRoomMeta.textContent = `by ${active.creatorName} · ${formatTempCountdown(active.expiresAt - Date.now())}`;
      els.tempRoomDesc.textContent = active.description || "";
      els.tempRoomDesc.classList.toggle("is-hidden", !active.description);
      const canDelete =
        active.creatorAccountId === accountId() ||
        state.user?.role === "owner" ||
        state.user?.role === "admin";
      els.tempRoomDelete?.classList.toggle("is-hidden", !canDelete);
    }
  }
  if (els.pollBtn) els.pollBtn.classList.toggle("is-hidden", Boolean(active));
  // Temporary rooms take GIFs (provider URLs) but not uploads.
  if (els.attachBtn) els.attachBtn.classList.toggle("is-hidden", Boolean(active));
  if (els.pinnedBar) els.pinnedBar.classList.toggle("is-hidden", Boolean(active) || !state.pinned?.length);
  if (els.composerInput) {
    els.composerInput.placeholder = active
      ? `Message temporary room “${active.name}”…`
      : "Message the space…";
  }
}

function updateTempCooldownBox() {
  if (!els.tempConvAvailability) return;
  const cd = state.tempCooldown;
  if (cd && !cd.canCreate) {
    els.tempConvAvailability.classList.add("temp-cooldown-box--locked");
    const nextStr = cd.nextEligibleAt ? new Date(cd.nextEligibleAt).toLocaleString() : "";
    els.tempConvAvailability.textContent = `${cd.message}${nextStr ? ` Next eligible: ${nextStr}.` : ""}`;
    if (els.tempConvSubmit) els.tempConvSubmit.disabled = true;
  } else {
    els.tempConvAvailability.classList.remove("temp-cooldown-box--locked");
    els.tempConvAvailability.textContent = "Available now. Creating one starts a 7-day rolling cooldown for your account across all spaces.";
    if (els.tempConvSubmit) els.tempConvSubmit.disabled = false;
  }
}

async function loadTempConversations() {
  if (!state.slug) return;
  const slug = state.slug;
  try {
    const data = await api("/temp-conversations");
    if (state.slug !== slug) return;
    state.tempConvs = Array.isArray(data.conversations) ? data.conversations : [];
    state.tempCooldown = data.cooldown || null;
    if (state.activeTempConv) {
      const stillActive = state.tempConvs.find((c) => c.id === state.activeTempConv.id);
      if (!stillActive) {
        handleTempConvExpired();
        return;
      }
      state.activeTempConv = stillActive;
    }
    renderTempConvUi();
    updateTempCooldownBox();
  } catch {}
}

function stopTempStream() {
  if (state.tempStreamRetryTimer) clearTimeout(state.tempStreamRetryTimer);
  state.tempStreamRetryTimer = null;
  if (state.tempStreamController) {
    try { state.tempStreamController.abort(); } catch {}
    state.tempStreamController = null;
  }
}

function applyTempFeed(data) {
  if (!data || !state.activeTempConv) return;
  if (data.conversation) state.activeTempConv = data.conversation;
  let dirty = false;
  const seen = new Set(state.messages.map((m) => m.id));
  for (const msg of data.messages ?? []) {
    if (seen.has(msg.id)) continue;
    state.messages.push(msg);
    seen.add(msg.id);
    if (msg.id > state.lastId) state.lastId = msg.id;
    dirty = true;
  }
  for (const edited of data.edited ?? []) {
    const index = state.messages.findIndex((m) => m.id === edited.id);
    if (index === -1) continue;
    if (state.messages[index].body !== edited.body || state.messages[index].edited_at !== edited.edited_at) {
      state.messages[index] = {
        ...state.messages[index],
        body: edited.body ?? "",
        edited_at: edited.edited_at ?? null,
      };
      dirty = true;
    }
  }
  for (const del of data.deleted ?? []) {
    const idx = state.messages.findIndex((m) => m.id === del.id);
    if (idx !== -1) {
      state.messages.splice(idx, 1);
      dirty = true;
    }
  }
  const reactions = data.reactions ?? {};
  for (const m of state.messages) {
    const next = reactions[m.id] ?? [];
    if (JSON.stringify(m.reactions ?? []) !== JSON.stringify(next)) {
      m.reactions = next;
      dirty = true;
    }
  }
  state.pendingMessages = (state.pendingMessages || []).filter(
    (temp) => temp.pendingStatus === "failed" || !(state.messages || []).some((m) => m.clientId && m.clientId === temp.clientId),
  );
  state.since = data.now ?? Date.now();
  renderTempConvUi();
  if (dirty) renderThread();
}

async function refreshTempMessages() {
  if (!state.activeTempConv) return;
  const convId = state.activeTempConv.id;
  try {
    const data = await api(`/temp-conversations/${convId}/messages?after=${state.lastId}&since=${state.since}`);
    if (state.activeTempConv?.id !== convId) return;
    applyTempFeed(data);
  } catch (error) {
    if (error.status === 410) handleTempConvExpired();
  }
}

function startTempStream(convId) {
  stopTempStream();
  if (!state.slug || !convId) return;
  const controller = new AbortController();
  state.tempStreamController = controller;
  const slug = state.slug;
  (async () => {
    try {
      const token = await currentToken();
      const url = `/api/temp-conversations/${convId}/events?after=${encodeURIComponent(state.lastId)}&since=${encodeURIComponent(state.since)}&space=${encodeURIComponent(slug)}`;
      const res = await fetch(url, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
        credentials: "same-origin",
      });
      if (res.status === 410) {
        handleTempConvExpired();
        return;
      }
      if (!res.ok || !res.body) throw new Error(`temp stream ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const evt = JSON.parse(line);
            if (evt.type === "expired") {
              handleTempConvExpired();
              return;
            }
            if (evt.type === "typing" && Number(evt.targetId) === Number(convId)) {
              applyTypingSnapshot("temp", String(convId), evt.typists || []);
              continue;
            }
            if (evt.type === "temp_feed" && state.activeTempConv?.id === convId) {
              applyTempFeed(evt.data);
            }
          } catch {}
        }
      }
    } catch {
      /* handled in finally */
    } finally {
      if (!controller.signal.aborted && state.activeTempConv?.id === convId) {
        state.tempStreamRetryTimer = setTimeout(() => startTempStream(convId), 1000);
      }
    }
  })();
}

function handleTempConvExpired(msg = "This Temporary Conversation has expired.") {
  if (!state.activeTempConv) return;
  toast(msg);
  closeTempConversationView();
  loadTempConversations();
}

async function openTempConversation(conv) {
  if (!conv) return;
  clearOutgoingTyping();
  state.spaceAnchored = false;
  els.jumpLatestBar?.classList.add("is-hidden");
  stopStream();
  stopTempStream();
  clearReply();
  state.editingId = null;
  state.pendingMessages = [];
  state.messages = [];
  state.lastId = 0;
  state.since = 0;
  state.activeTempConv = conv;
  renderTempConvUi();
  renderPulseBar();
  renderTypingBar();
  renderThread();
  clearInterval(state.tempTimerInterval);
  state.tempTimerInterval = setInterval(() => {
    if (!state.activeTempConv) return;
    if (Date.now() >= state.activeTempConv.expiresAt) {
      handleTempConvExpired();
      return;
    }
    renderTempConvUi();
  }, 1000);
  await refreshTempMessages();
  restoreSpaceDraft();
  if (state.activeTempConv?.id === conv.id) {
    startTempStream(conv.id);
  }
}

async function closeTempConversationView() {
  saveSpaceDraft();
  clearOutgoingTyping();
  state.spaceAnchored = false;
  els.jumpLatestBar?.classList.add("is-hidden");
  stopTempStream();
  clearInterval(state.tempTimerInterval);
  state.tempTimerInterval = null;
  state.activeTempConv = null;
  clearReply();
  state.editingId = null;
  state.pendingMessages = [];
  state.messages = [];
  state.lastId = 0;
  state.since = 0;
  renderTempConvUi();
  renderPulseBar();
  renderTypingBar();
  if (state.slug) {
    await refresh().catch(() => undefined);
    renderThread();
    restoreSpaceDraft();
    startStream();
  }
}

els.tempConvBtn?.addEventListener("click", async () => {
  if (!state.slug) return;
  if (els.tempConvError) els.tempConvError.hidden = true;
  if (els.tempConvForm) els.tempConvForm.reset();
  updateTempCooldownBox();
  els.tempConvDialog?.showModal();
  await loadTempConversations();
});

els.tempConvClose?.addEventListener("click", () => els.tempConvDialog?.close());
els.tempConvCancel?.addEventListener("click", () => els.tempConvDialog?.close());
els.tempConvDialog?.addEventListener("click", (e) => {
  if (e.target === els.tempConvDialog) els.tempConvDialog.close();
});

els.tempConvForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.slug) return;
  els.tempConvError.hidden = true;
  els.tempConvSubmit.disabled = true;
  try {
    const name = els.tempConvName.value.trim();
    const description = els.tempConvDesc.value.trim();
    const data = await api("/temp-conversations", {
      method: "POST",
      body: { name, description },
    });
    if (data.cooldown) state.tempCooldown = data.cooldown;
    els.tempConvDialog.close();
    await loadTempConversations();
    if (data.conversation) await openTempConversation(data.conversation);
    toast("Temporary Conversation created (expires in 48 hours).");
  } catch (error) {
    els.tempConvError.textContent = error.message || "Couldn't create Temporary Conversation.";
    els.tempConvError.hidden = false;
    await loadTempConversations();
  } finally {
    updateTempCooldownBox();
  }
});

els.tempRoomExit?.addEventListener("click", () => closeTempConversationView());
els.tempRoomDelete?.addEventListener("click", async () => {
  const active = state.activeTempConv;
  if (!active) return;
  if (!window.confirm(`Close and delete “${active.name}”? (This will not reset your 7-day creation cooldown.)`)) return;
  try {
    await api(`/temp-conversations/${active.id}`, { method: "DELETE" });
    toast("Temporary Conversation closed.");
    await closeTempConversationView();
    await loadTempConversations();
  } catch (error) {
    toast(error.message || "Couldn't close Temporary Conversation.");
  }
});

/* ----------------------------------------------------------- polls (web) */

function resetPollOptionsEditor() {
  if (!els.pollOptionsList) return;
  els.pollOptionsList.replaceChildren();
  addPollOptionRow("Option 1");
  addPollOptionRow("Option 2");
}

function addPollOptionRow(placeholder = "Another option") {
  if (!els.pollOptionsList) return;
  if (els.pollOptionsList.children.length >= 10) return;
  const row = document.createElement("div");
  row.className = "poll-opt-row";
  const input = document.createElement("input");
  input.className = "input";
  input.maxLength = 120;
  input.placeholder = placeholder;
  const del = document.createElement("button");
  del.type = "button";
  del.className = "icon-btn";
  del.textContent = "✕";
  del.setAttribute("aria-label", "Remove option");
  del.addEventListener("click", () => {
    if (els.pollOptionsList.children.length <= 2) {
      toast("A poll needs at least 2 options.");
      return;
    }
    row.remove();
  });
  row.append(input, del);
  els.pollOptionsList.append(row);
}

els.pollBtn?.addEventListener("click", () => {
  if (state.activeTempConv) {
    toast("Polls can only be created in the main space.");
    return;
  }
  els.pollForm?.reset();
  if (els.pollError) els.pollError.hidden = true;
  resetPollOptionsEditor();
  els.pollDialog?.showModal();
  els.pollQuestion?.focus();
});

els.pollAddOption?.addEventListener("click", () => addPollOptionRow(`Option ${els.pollOptionsList.children.length + 1}`));
els.pollClose?.addEventListener("click", () => els.pollDialog?.close());
els.pollCancel?.addEventListener("click", () => els.pollDialog?.close());
els.pollDialog?.addEventListener("click", (e) => {
  if (e.target === els.pollDialog) els.pollDialog.close();
});

els.pollForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.pollError.hidden = true;
  const question = els.pollQuestion.value.trim();
  const options = [...els.pollOptionsList.querySelectorAll("input")]
    .map((i) => i.value.trim())
    .filter(Boolean);
  if (question.length < 2) {
    els.pollError.textContent = "Enter a poll question (2+ characters).";
    els.pollError.hidden = false;
    return;
  }
  if (options.length < 2) {
    els.pollError.textContent = "Enter at least 2 answer options.";
    els.pollError.hidden = false;
    return;
  }
  const expiresVal = els.pollExpiry?.value || "";
  els.pollSubmit.disabled = true;
  try {
    const data = await api("/polls", {
      method: "POST",
      body: {
        question,
        options,
        multipleChoice: Boolean(els.pollMulti?.checked),
        expiresInMinutes: expiresVal ? Number(expiresVal) : null,
        clientId: `poll${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    });
    if (data.message && !state.messages.some((m) => m.id === data.message.id)) {
      state.messages.push(data.message);
      state.messages.sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
      state.lastId = Math.max(state.lastId, Number(data.message.id) || 0);
      renderThread();
      scrollThreadToBottom();
    }
    els.pollDialog.close();
  } catch (error) {
    els.pollError.textContent = error.message || "Couldn't create poll.";
    els.pollError.hidden = false;
  } finally {
    els.pollSubmit.disabled = false;
  }
});

/* ================================================================
 * DISTINCTIVE FEATURES: Typing, Search, Saved, Pulse, Catch-up
 * ================================================================ */

let outgoingTyping = null;
let outgoingTypingTimer = null;
let lastTypingSentAt = 0;

function activeTypingDescriptor() {
  if (els.app && !els.app.classList.contains("app--dm") && state.slug) {
    if (state.activeTempConv) {
      return { targetType: "temp", targetId: String(state.activeTempConv.id), space: state.slug };
    }
    return { targetType: "space", targetId: state.slug, space: state.slug };
  }
  if (els.app?.classList.contains("app--dm") && state.dm.conversationId) {
    return { targetType: "dm", targetId: String(state.dm.conversationId) };
  }
  return null;
}

function typingKey(targetType, targetId) {
  return `${targetType}:${targetId}`;
}

function formatTypingLabel(typists) {
  const names = typists.map((t) => t.name || "Someone");
  if (!names.length) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (names.length === 3) return `${names[0]}, ${names[1]}, and ${names[2]} are typing…`;
  return `${names[0]}, ${names[1]}, and ${names.length - 2} others are typing…`;
}

function renderTypingBarFor(target, el) {
  if (!el) return;
  if (!target) {
    el.classList.add("is-hidden");
    el.replaceChildren();
    return;
  }
  const map = state.typingMap.get(typingKey(target.targetType, target.targetId));
  const now = Date.now();
  const me = accountId();
  const active = [];
  if (map) {
    for (const [acct, entry] of map.entries()) {
      if (entry.expiresAt <= now) {
        map.delete(acct);
        continue;
      }
      if (acct === me) continue;
      active.push(entry);
    }
  }
  if (!active.length) {
    el.classList.add("is-hidden");
    el.replaceChildren();
    return;
  }
  const dots = document.createElement("span");
  dots.className = "typing-dots";
  dots.innerHTML = "<i></i><i></i><i></i>";
  const text = document.createElement("span");
  text.textContent = formatTypingLabel(active);
  el.replaceChildren(dots, text);
  el.classList.remove("is-hidden");
}

function renderTypingBar() {
  const spaceTarget = state.slug
    ? (state.activeTempConv
        ? { targetType: "temp", targetId: String(state.activeTempConv.id) }
        : { targetType: "space", targetId: state.slug })
    : null;
  renderTypingBarFor(spaceTarget, els.spaceTyping);
  const dmTarget = state.dm.conversationId
    ? { targetType: "dm", targetId: String(state.dm.conversationId) }
    : null;
  renderTypingBarFor(dmTarget, els.dmTyping);
}

function applyTypingSnapshot(targetType, targetId, typists) {
  const key = typingKey(targetType, targetId);
  const next = new Map();
  for (const t of typists || []) {
    if (!t?.accountId) continue;
    next.set(t.accountId, {
      accountId: t.accountId,
      name: t.name || "Someone",
      expiresAt: Number(t.expiresAt) || Date.now() + 5500,
    });
  }
  state.typingMap.set(key, next);
  renderTypingBar();
}

function applyTypingDelta(payload) {
  if (!payload?.targetType || !payload?.targetId || !payload?.accountId) return;
  const key = typingKey(payload.targetType, String(payload.targetId));
  let map = state.typingMap.get(key);
  if (!map) {
    map = new Map();
    state.typingMap.set(key, map);
  }
  if (payload.typing) {
    map.set(payload.accountId, {
      accountId: payload.accountId,
      name: payload.name || "Someone",
      expiresAt: Number(payload.expiresAt) || Date.now() + 6000,
    });
  } else {
    map.delete(payload.accountId);
  }
  renderTypingBar();
}

function sendTypingSignal(target, typing) {
  if (!target?.targetType || !target?.targetId) return;
  api("/typing", {
    method: "POST",
    body: {
      targetType: target.targetType,
      targetId: target.targetId,
      space: target.space || undefined,
      typing: Boolean(typing),
    },
    space: target.space || "",
  }).catch(() => undefined);
}

function clearOutgoingTyping() {
  clearTimeout(outgoingTypingTimer);
  outgoingTypingTimer = null;
  if (outgoingTyping) {
    const prev = outgoingTyping;
    outgoingTyping = null;
    lastTypingSentAt = 0;
    sendTypingSignal(prev, false);
  }
}

function handleComposerTyping(value) {
  const target = activeTypingDescriptor();
  if (!target) return;
  const hasText = String(value || "").trim().length > 0;
  if (!hasText) {
    clearOutgoingTyping();
    return;
  }
  const now = Date.now();
  const sameTarget = outgoingTyping && outgoingTyping.targetType === target.targetType && outgoingTyping.targetId === target.targetId;
  if (!sameTarget && outgoingTyping) clearOutgoingTyping();
  if (!sameTarget || now - lastTypingSentAt >= 2800) {
    outgoingTyping = target;
    lastTypingSentAt = now;
    sendTypingSignal(target, true);
  }
  clearTimeout(outgoingTypingTimer);
  outgoingTypingTimer = setTimeout(() => clearOutgoingTyping(), 4000);
}

setInterval(() => renderTypingBar(), 1500);

/* ---------------- Jump to specific message (?around=) */

function scrollToDmMessage(id) {
  const row = els.dmMessages?.querySelector(`[data-message-id="${id}"]`);
  if (!row) {
    toast("That message isn't loaded here.");
    return;
  }
  row.scrollIntoView({ block: "center", behavior: "smooth" });
  row.classList.remove("dm-msg--flash");
  void row.offsetWidth;
  row.classList.add("dm-msg--flash");
  setTimeout(() => row.classList.remove("dm-msg--flash"), 1400);
}

async function jumpToMessage(ref) {
  if (!ref || !ref.messageId) return;
  els.searchDialog?.close();
  els.savedDialog?.close();
  els.catchupDialog?.close();
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);

  try {
    if (ref.sourceKind === "dm") {
      const convId = Number(ref.conversationId);
      if (!convId) return;
      if (!state.dmConversations.some((c) => Number(c.id) === convId)) {
        await refreshDmConversations().catch(() => undefined);
      }
      const conv = state.dmConversations.find((c) => Number(c.id) === convId);
      if (conv && state.dm.conversationId !== convId) {
        mountDmConversation(convId, conv.other, []);
      } else if (!els.app.classList.contains("app--dm")) {
        els.app.classList.add("app--dm");
        els.dmView?.classList.remove("is-hidden");
        els.dmThread?.classList.remove("is-hidden");
        els.dmEmpty?.classList.add("is-hidden");
      }
      const data = await api(`/dms/${convId}/messages?around=${encodeURIComponent(ref.messageId)}`, { space: "" });
      state.dm.messages = Array.isArray(data.messages) ? data.messages : [];
      state.dm.hasMore = Boolean(data.hasMore);
      state.dm.hasMoreMap.set(convId, state.dm.hasMore);
      state.dm.anchored = Boolean(data.hasNewer);
      els.dmJumpLatestBar?.classList.toggle("is-hidden", !state.dm.anchored);
      state.dm.lastId = state.dm.messages.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
      renderDmThread({ scrollToBottom: false });
      setTimeout(() => scrollToDmMessage(ref.messageId), 60);
      api(`/dms/${convId}/read`, { method: "POST", space: "" }).catch(() => undefined);
      startDmStream();
      startDmPolling();
      return;
    }

    const spaceSlug = ref.spaceSlug || ref.space || state.slug;
    if (!spaceSlug) return;
    closeDmView();

    if (ref.sourceKind === "temp") {
      const convId = Number(ref.tempConversationId);
      if (!convId) return;
      if (state.slug !== spaceSlug) {
        await switchSpace({ id: spaceSlug, name: ref.spaceName || spaceSlug });
      }
      await loadTempConversations().catch(() => undefined);
      const conv = (state.tempConvs || []).find((c) => Number(c.id) === convId)
        || { id: convId, name: ref.tempConversationName || "Temporary Conversation", expiresAt: Date.now() + 60000 };
      if (state.activeTempConv?.id !== convId) {
        await openTempConversation(conv);
      }
      const data = await api(`/temp-conversations/${convId}/messages?around=${encodeURIComponent(ref.messageId)}&space=${encodeURIComponent(spaceSlug)}`);
      state.messages = Array.isArray(data.messages) ? data.messages : [];
      state.spaceAnchored = Boolean(data.hasNewer);
      els.jumpLatestBar?.classList.toggle("is-hidden", !state.spaceAnchored);
      state.lastId = state.messages.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
      renderThread();
      setTimeout(() => scrollToMessage(ref.messageId), 60);
      return;
    }

    if (state.activeTempConv) {
      await closeTempConversationView();
    }
    if (state.slug !== spaceSlug) {
      await switchSpace({ id: spaceSlug, name: ref.spaceName || spaceSlug });
    }
    const already = state.messages.some((m) => Number(m.id) === Number(ref.messageId));
    if (already && !state.spaceAnchored) {
      scrollToMessage(ref.messageId);
      markCurrentSpaceRead();
      return;
    }
    const data = await api(`/feed?around=${encodeURIComponent(ref.messageId)}&space=${encodeURIComponent(spaceSlug)}`);
    state.messages = Array.isArray(data.messages) ? data.messages : [];
    state.pinned = Array.isArray(data.pinned) ? data.pinned : state.pinned;
    state.spaceAnchored = Boolean(data.hasNewer);
    els.jumpLatestBar?.classList.toggle("is-hidden", !state.spaceAnchored);
    state.lastId = state.messages.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
    renderThread();
    setTimeout(() => scrollToMessage(ref.messageId), 60);
    markCurrentSpaceRead();
  } catch (error) {
    toast(error.message || "Couldn't jump to that message.");
  }
}

els.jumpLatestBtn?.addEventListener("click", async () => {
  state.spaceAnchored = false;
  els.jumpLatestBar?.classList.add("is-hidden");
  state.messages = [];
  state.lastId = 0;
  state.since = 0;
  await refresh().catch(() => undefined);
  renderThread();
  scrollThreadToBottom();
});

els.dmJumpLatestBtn?.addEventListener("click", async () => {
  state.dm.anchored = false;
  els.dmJumpLatestBar?.classList.add("is-hidden");
  state.dm.messages = [];
  state.dm.lastId = 0;
  await loadDmInitial();
  if (els.dmMessages) els.dmMessages.scrollTop = els.dmMessages.scrollHeight;
});

/* ---------------- Advanced Message Search */

function highlightMatchNode(text, query) {
  const wrap = document.createElement("span");
  const str = String(text || "");
  const clean = String(query || "").replace(/^"|"$/g, "").trim();
  if (!clean || !str) {
    wrap.textContent = str;
    return wrap;
  }
  const lower = str.toLowerCase();
  const needle = clean.toLowerCase();
  let pos = 0;
  while (pos < str.length) {
    const idx = lower.indexOf(needle, pos);
    if (idx === -1) {
      wrap.append(document.createTextNode(str.slice(pos)));
      break;
    }
    if (idx > pos) wrap.append(document.createTextNode(str.slice(pos, idx)));
    const mark = document.createElement("mark");
    mark.className = "search-hl";
    mark.textContent = str.slice(idx, idx + needle.length);
    wrap.append(mark);
    pos = idx + needle.length;
  }
  return wrap;
}

function openSearchDialogForCurrentContext() {
  const inDm = els.app?.classList.contains("app--dm") && state.dm.conversationId;
  state.searchState.cursor = null;
  state.searchState.results = [];
  if (inDm) {
    state.searchState.scope = "dm";
    state.searchState.targetId = String(state.dm.conversationId);
    state.searchState.label = `Direct message with ${state.dm.other?.displayName || state.dm.other?.username || "friend"}`;
  } else if (state.activeTempConv) {
    state.searchState.scope = "temp";
    state.searchState.targetId = String(state.activeTempConv.id);
    state.searchState.label = `Temporary: ${state.activeTempConv.name}`;
  } else if (state.slug) {
    state.searchState.scope = "space";
    state.searchState.targetId = state.slug;
    state.searchState.label = `Space: ${state.space?.name || state.slug}`;
  } else {
    toast("Open a space or direct message to search.");
    return;
  }
  if (els.searchScopePill) els.searchScopePill.textContent = state.searchState.label;
  if (els.searchStatus) els.searchStatus.textContent = "Enter keywords, \"exact phrase\", sender, date range, or message types.";
  els.searchResults?.replaceChildren();
  els.searchMore?.classList.add("is-hidden");
  els.searchDialog?.showModal();
  els.searchQuery?.focus();
}

function renderSearchResults(append = false) {
  if (!els.searchResults) return;
  if (!append) els.searchResults.replaceChildren();
  const list = append ? [] : state.searchState.results;
  const itemsToRender = append ? state.searchState.lastBatch || [] : list;
  for (const r of itemsToRender) {
    const card = document.createElement("div");
    card.className = "feature-card feature-card--clickable";

    const head = document.createElement("div");
    head.className = "feature-card__head";
    const who = document.createElement("div");
    who.className = "feature-card__who";
    const av = avatarEl(r.senderName || "?", "#8b7cff", r.senderAvatar);
    av.classList.add("avatar--sm");
    const name = document.createElement("span");
    name.className = "feature-card__title";
    name.textContent = r.senderName || "Unknown";
    who.append(av, name);
    const ts = document.createElement("span");
    ts.className = "feature-card__meta";
    ts.textContent = `${dayLabel(r.createdAt)} · ${timeLabel(r.createdAt)}`;
    head.append(who, ts);

    const body = document.createElement("div");
    body.className = "feature-card__body";
    const snippet = r.poll?.question
      ? `📊 Poll: ${r.poll.question}`
      : (r.body || r.media?.[0]?.name || "(attachment)");
    body.append(highlightMatchNode(snippet.slice(0, 260), state.searchState.lastQuery));

    const badges = document.createElement("div");
    badges.className = "feature-card__badges";
    if (r.hasPoll) {
      const p = document.createElement("span");
      p.className = "feature-pill";
      p.textContent = "Poll";
      badges.append(p);
    }
    for (const m of r.media || []) {
      const p = document.createElement("span");
      p.className = "feature-pill";
      p.textContent = m.kind || "file";
      badges.append(p);
    }

    card.append(head, body);
    if (badges.children.length) card.append(badges);
    card.addEventListener("click", () => {
      jumpToMessage({
        sourceKind: r.sourceKind,
        spaceSlug: r.spaceSlug || state.slug,
        conversationId: r.conversationId || state.dm.conversationId,
        tempConversationId: r.tempConversationId || state.activeTempConv?.id,
        messageId: r.id,
      });
    });
    els.searchResults.append(card);
  }
}

async function runMessageSearch({ append = false } = {}) {
  if (state.searchState.loading) return;
  const s = state.searchState;
  const q = els.searchQuery?.value.trim() || "";
  const sender = els.searchSender?.value.trim() || "";
  const fromStr = els.searchFrom?.value || "";
  const toStr = els.searchTo?.value || "";
  const fromMs = fromStr ? new Date(`${fromStr}T00:00:00`).getTime() : "";
  const toMs = toStr ? new Date(`${toStr}T23:59:59.999`).getTime() : "";
  const types = [...s.types].join(",");

  if (!append) {
    s.cursor = null;
    s.results = [];
  }
  s.lastQuery = q;
  s.loading = true;
  if (els.searchStatus) els.searchStatus.textContent = "Searching…";

  const params = new URLSearchParams({ scope: s.scope });
  if (s.scope === "space") params.set("space", s.targetId);
  else if (s.scope === "dm") params.set("conversation", s.targetId);
  else if (s.scope === "temp") {
    params.set("space", state.slug);
    params.set("tempConversation", s.targetId);
  }
  if (q) params.set("q", q);
  if (sender) params.set("sender", sender);
  if (fromMs) params.set("from", String(fromMs));
  if (toMs) params.set("to", String(toMs));
  if (types) params.set("types", types);
  if (append && s.cursor) params.set("cursor", String(s.cursor));

  try {
    const data = await api(`/search?${params.toString()}`, { space: s.scope === "dm" ? "" : state.slug });
    const batch = Array.isArray(data.results) ? data.results : [];
    s.lastBatch = batch;
    s.results = append ? [...s.results, ...batch] : batch;
    s.cursor = data.nextCursor || null;
    if (els.searchStatus) {
      els.searchStatus.textContent = s.results.length
        ? `Showing ${s.results.length} matching message${s.results.length === 1 ? "" : "s"}. Click a result to jump to it.`
        : "No messages matched those filters.";
    }
    renderSearchResults(append);
    els.searchMore?.classList.toggle("is-hidden", !data.hasMore);
  } catch (error) {
    if (els.searchStatus) els.searchStatus.textContent = error.message || "Search failed.";
  } finally {
    s.loading = false;
  }
}

els.searchBtn?.addEventListener("click", openSearchDialogForCurrentContext);
els.dmSearchBtn?.addEventListener("click", openSearchDialogForCurrentContext);
els.searchClose?.addEventListener("click", () => els.searchDialog?.close());
els.searchDialog?.addEventListener("click", (e) => {
  if (e.target === els.searchDialog) els.searchDialog.close();
});
els.searchForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  runMessageSearch({ append: false });
});
els.searchMore?.addEventListener("click", () => runMessageSearch({ append: true }));
els.searchTypes?.addEventListener("click", (e) => {
  const btn = e.target.closest(".type-chip");
  if (!btn) return;
  const type = btn.dataset.type;
  if (!type) return;
  if (state.searchState.types.has(type)) state.searchState.types.delete(type);
  else state.searchState.types.add(type);
  btn.classList.toggle("is-active", state.searchState.types.has(type));
});
els.searchReset?.addEventListener("click", () => {
  if (els.searchQuery) els.searchQuery.value = "";
  if (els.searchSender) els.searchSender.value = "";
  if (els.searchFrom) els.searchFrom.value = "";
  if (els.searchTo) els.searchTo.value = "";
  state.searchState.types.clear();
  els.searchTypes?.querySelectorAll(".type-chip").forEach((c) => c.classList.remove("is-active"));
  els.searchResults?.replaceChildren();
  els.searchMore?.classList.add("is-hidden");
  if (els.searchStatus) els.searchStatus.textContent = "Filters cleared.";
});

/* ---------------- Saved Messages & Collections */

async function saveMessageFromUi(payload) {
  try {
    await api("/saved", {
      method: "POST",
      body: payload,
      space: "",
    });
    toast("Saved to your Saved messages.");
  } catch (error) {
    toast(error.message || "Couldn't save message.");
  }
}

async function loadSavedMessages() {
  const q = els.savedSearch?.value.trim() || "";
  const col = state.savedState.activeCollection || "all";
  if (els.savedStatus) els.savedStatus.textContent = "Loading saved messages…";
  try {
    const params = new URLSearchParams({ collectionId: col });
    if (q) params.set("q", q);
    const data = await api(`/saved?${params.toString()}`, { space: "" });
    state.savedState.collections = Array.isArray(data.collections) ? data.collections : [];
    state.savedState.items = Array.isArray(data.items) ? data.items : [];
    state.savedState.totalCount = data.totalCount || 0;
    state.savedState.uncategorizedCount = data.uncategorizedCount || 0;
    renderSavedDialog();
  } catch (error) {
    if (els.savedStatus) els.savedStatus.textContent = error.message || "Couldn't load saved messages.";
  }
}

function renderSavedDialog() {
  const colsEl = els.savedCollections;
  const listEl = els.savedList;
  if (!colsEl || !listEl) return;

  colsEl.replaceChildren();
  const makePill = (id, label, count) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `type-chip${state.savedState.activeCollection === String(id) ? " is-active" : ""}`;
    btn.textContent = count !== undefined ? `${label} (${count})` : label;
    btn.addEventListener("click", () => {
      state.savedState.activeCollection = String(id);
      loadSavedMessages();
    });
    colsEl.append(btn);
  };
  makePill("all", "All", state.savedState.totalCount);
  makePill("uncategorized", "Uncategorized", state.savedState.uncategorizedCount);
  for (const c of state.savedState.collections) {
    makePill(String(c.id), c.name, c.count);
  }

  const isCustomCol = !["all", "uncategorized"].includes(state.savedState.activeCollection);
  els.savedColActions?.classList.toggle("is-hidden", !isCustomCol);

  const items = state.savedState.items || [];
  if (els.savedStatus) {
    els.savedStatus.textContent = items.length
      ? `${items.length} saved item${items.length === 1 ? "" : "s"}.`
      : "No saved messages in this view yet. Right-click or tap any message → Save message.";
  }

  listEl.replaceChildren();
  for (const item of items) {
    const card = document.createElement("div");
    card.className = "feature-card";

    const head = document.createElement("div");
    head.className = "feature-card__head";
    const left = document.createElement("div");
    left.className = "feature-card__who";
    const av = avatarEl(item.unavailable ? "?" : (item.senderName || "?"), "#8b7cff", item.senderAvatar);
    av.classList.add("avatar--sm");
    const title = document.createElement("span");
    title.className = "feature-card__title";
    title.textContent = item.unavailable ? "Message unavailable" : (item.senderName || "Member");
    const where = document.createElement("span");
    where.className = "feature-card__meta";
    const origin = item.sourceKind === "dm"
      ? `DM · ${item.conversationName || "Conversation"}`
      : item.sourceKind === "temp"
        ? `Temp · ${item.tempConversationName || "Room"}`
        : `#${item.spaceName || item.spaceSlug || "Space"}`;
    where.textContent = origin;
    left.append(av, title, where);
    head.append(left);

    const body = document.createElement("div");
    body.className = "feature-card__body";
    if (item.unavailable) {
      const pill = document.createElement("span");
      pill.className = "feature-pill feature-pill--warn";
      pill.textContent = item.unavailableReason || "Original message was deleted or expired.";
      body.append(pill);
    } else {
      body.textContent = item.poll?.question
        ? `📊 Poll: ${item.poll.question}`
        : (item.body || item.media?.[0]?.name || "(attachment)");
    }

    const actions = document.createElement("div");
    actions.className = "feature-card__actions";

    const select = document.createElement("select");
    select.className = "input input--small";
    select.setAttribute("aria-label", "Collection");
    const optNone = document.createElement("option");
    optNone.value = "";
    optNone.textContent = "Uncategorized";
    select.append(optNone);
    for (const c of state.savedState.collections) {
      const opt = document.createElement("option");
      opt.value = String(c.id);
      opt.textContent = c.name;
      select.append(opt);
    }
    select.value = item.collectionId ? String(item.collectionId) : "";
    select.addEventListener("change", async () => {
      try {
        await api(`/saved/${item.id}`, {
          method: "PATCH",
          body: { collectionId: select.value ? Number(select.value) : null },
          space: "",
        });
        loadSavedMessages();
      } catch (error) {
        toast(error.message || "Couldn't move item.");
      }
    });
    actions.append(select);

    if (!item.unavailable) {
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "btn btn--ghost btn--small";
      jump.textContent = "Jump to message";
      jump.addEventListener("click", () => {
        jumpToMessage({
          sourceKind: item.sourceKind,
          spaceSlug: item.spaceSlug,
          spaceName: item.spaceName,
          conversationId: item.conversationId,
          tempConversationId: item.tempConversationId,
          tempConversationName: item.tempConversationName,
          messageId: item.messageId,
        });
      });
      actions.append(jump);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn--ghost btn--small btn--danger-ghost";
    del.textContent = "Remove";
    del.addEventListener("click", async () => {
      try {
        await api(`/saved/${item.id}`, { method: "DELETE", space: "" });
        loadSavedMessages();
      } catch (error) {
        toast(error.message || "Couldn't remove item.");
      }
    });
    actions.append(del);

    card.append(head, body, actions);
    listEl.append(card);
  }
}

els.navSaved?.addEventListener("click", () => {
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
  els.savedDialog?.showModal();
  loadSavedMessages();
});
els.savedClose?.addEventListener("click", () => els.savedDialog?.close());
els.savedDialog?.addEventListener("click", (e) => {
  if (e.target === els.savedDialog) els.savedDialog.close();
});
let savedSearchTimer = null;
els.savedSearch?.addEventListener("input", () => {
  clearTimeout(savedSearchTimer);
  savedSearchTimer = setTimeout(() => loadSavedMessages(), 250);
});
els.savedNewColBtn?.addEventListener("click", async () => {
  const name = window.prompt("New collection name (e.g. Study, Important, Ideas, Work):");
  if (!name || !name.trim()) return;
  try {
    const data = await api("/saved/collections", { method: "POST", body: { name: name.trim() }, space: "" });
    if (data.collection) state.savedState.activeCollection = String(data.collection.id);
    loadSavedMessages();
  } catch (error) {
    toast(error.message || "Couldn't create collection.");
  }
});
els.savedRenameCol?.addEventListener("click", async () => {
  const id = state.savedState.activeCollection;
  const current = state.savedState.collections.find((c) => String(c.id) === id);
  if (!current) return;
  const next = window.prompt("Rename collection:", current.name);
  if (!next || !next.trim()) return;
  try {
    await api(`/saved/collections/${id}`, { method: "PATCH", body: { name: next.trim() }, space: "" });
    loadSavedMessages();
  } catch (error) {
    toast(error.message || "Couldn't rename collection.");
  }
});
els.savedDeleteCol?.addEventListener("click", async () => {
  const id = state.savedState.activeCollection;
  const current = state.savedState.collections.find((c) => String(c.id) === id);
  if (!current) return;
  if (!window.confirm(`Delete collection “${current.name}”? Saved messages stay in Uncategorized.`)) return;
  try {
    await api(`/saved/collections/${id}`, { method: "DELETE", space: "" });
    state.savedState.activeCollection = "all";
    loadSavedMessages();
  } catch (error) {
    toast(error.message || "Couldn't delete collection.");
  }
});

/* ---------------- Space Pulse — Temporary Activity Cards */

async function refreshPulses() {
  if (!state.slug) return;
  try {
    const data = await api(`/pulses?space=${encodeURIComponent(state.slug)}`);
    state.pulses = Array.isArray(data.pulses) ? data.pulses : [];
    renderPulseBar();
    if (els.pulseDialog?.open) renderPulseDialogList();
  } catch {}
}

const PULSE_LABELS = {
  studying: "Studying",
  gaming: "Gaming",
  chat: "Open to chat",
  help: "Need help",
  watching: "Watching something",
  custom: "Activity",
};

function pulseCategoryLabel(cat) {
  return PULSE_LABELS[String(cat || "").toLowerCase()] || String(cat || "Activity");
}

function renderPulseBar() {
  if (els.pulseBtn) {
    const activeCount = (state.pulses || []).filter((p) => p.expiresAt > Date.now()).length;
    els.pulseBtn.textContent = activeCount ? `⚡ Pulse (${activeCount})` : "⚡ Pulse";
  }
  if (!els.pulseBar) return;
  const active = (state.pulses || []).filter((p) => p.expiresAt > Date.now());
  if (!state.slug || state.activeTempConv || !active.length) {
    els.pulseBar.classList.add("is-hidden");
    els.pulseBar.replaceChildren();
    return;
  }
  els.pulseBar.replaceChildren();
  const label = document.createElement("span");
  label.className = "pulse-bar__label";
  label.textContent = "Pulse:";
  els.pulseBar.append(label);

  for (const p of active) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "pulse-chip";
    const catLabel = pulseCategoryLabel(p.category);
    chip.title = `${p.creatorName}: ${catLabel}${p.text ? " — " + p.text : ""} (click to join or view)`;
    const joinCount = (p.joins || []).length;
    const text = p.text ? `${catLabel}: ${p.text}` : catLabel;
    const bodySpan = document.createElement("span");
    bodySpan.textContent = `${p.emoji || "⚡"} ${p.creatorName} · ${text.slice(0, 44)}`;
    chip.append(bodySpan);
    if (joinCount) {
      const cnt = document.createElement("span");
      cnt.className = "pulse-chip__count";
      cnt.textContent = `+${joinCount}`;
      chip.append(cnt);
    }
    chip.addEventListener("click", () => {
      renderPulseDialogList();
      els.pulseDialog?.showModal();
    });
    els.pulseBar.append(chip);
  }
  els.pulseBar.classList.remove("is-hidden");
}

function renderPulseDialogList() {
  const list = els.pulseDialogList;
  if (!list) return;
  list.replaceChildren();
  const active = (state.pulses || []).filter((p) => p.expiresAt > Date.now());
  if (!active.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "No active pulses in this space right now.";
    list.append(empty);
    return;
  }
  const mod = state.user && (state.user.role === "owner" || state.user.role === "admin");
  for (const p of active) {
    const card = document.createElement("div");
    card.className = "feature-card";

    const head = document.createElement("div");
    head.className = "feature-card__head";
    const who = document.createElement("div");
    who.className = "feature-card__who";
    const av = avatarEl(p.creatorName || "?", p.creatorColor || "#8b7cff", p.creatorAvatar);
    av.classList.add("avatar--sm");
    const title = document.createElement("span");
    title.className = "feature-card__title";
    title.textContent = `${p.emoji || "⚡"} ${pulseCategoryLabel(p.category)} · ${p.creatorName}`;
    who.append(av, title);
    const exp = document.createElement("span");
    exp.className = "feature-card__meta";
    const minsLeft = Math.max(1, Math.ceil((p.expiresAt - Date.now()) / 60000));
    exp.textContent = minsLeft >= 60 ? `${Math.ceil(minsLeft / 60)}h left` : `${minsLeft}m left`;
    head.append(who, exp);

    card.append(head);
    if (p.text) {
      const body = document.createElement("div");
      body.className = "feature-card__body";
      body.textContent = p.text;
      card.append(body);
    }

    const actions = document.createElement("div");
    actions.className = "feature-card__actions";
    const joinBtn = document.createElement("button");
    joinBtn.type = "button";
    joinBtn.className = `btn btn--small ${p.joinedByMe ? "btn--primary" : "btn--ghost"}`;
    const joinCount = (p.joins || []).length;
    joinBtn.textContent = p.joinedByMe
      ? `Joined (${joinCount})`
      : joinCount
        ? `Join (${joinCount})`
        : "Join";
    joinBtn.addEventListener("click", async () => {
      try {
        const res = await api(`/pulses/${p.id}/join?space=${encodeURIComponent(state.slug)}`, { method: "POST", body: {} });
        state.pulses = Array.isArray(res.pulses) ? res.pulses : state.pulses;
        renderPulseBar();
        renderPulseDialogList();
      } catch (error) {
        toast(error.message || "Couldn't toggle join.");
      }
    });
    actions.append(joinBtn);

    if (p.mine || mod) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "btn btn--ghost btn--small btn--danger-ghost";
      rm.textContent = "Remove";
      rm.addEventListener("click", async () => {
        try {
          await api(`/pulses/${p.id}?space=${encodeURIComponent(state.slug)}`, { method: "DELETE" });
          state.pulses = state.pulses.filter((x) => x.id !== p.id);
          renderPulseBar();
          renderPulseDialogList();
        } catch (error) {
          toast(error.message || "Couldn't remove pulse.");
        }
      });
      actions.append(rm);
    }
    card.append(actions);
    list.append(card);
  }
}

let selectedPulseCategory = "studying";
els.pulsePresets?.addEventListener("click", (e) => {
  const btn = e.target.closest(".type-chip");
  if (!btn) return;
  selectedPulseCategory = btn.dataset.category || "custom";
  els.pulsePresets.querySelectorAll(".type-chip").forEach((c) => c.classList.toggle("is-active", c === btn));
  if (els.pulseEmoji && btn.dataset.emoji) els.pulseEmoji.value = btn.dataset.emoji;
});
els.pulseBtn?.addEventListener("click", () => {
  if (!state.slug) return;
  if (els.pulseError) els.pulseError.hidden = true;
  renderPulseDialogList();
  els.pulseDialog?.showModal();
  refreshPulses();
});
els.pulseClose?.addEventListener("click", () => els.pulseDialog?.close());
els.pulseDialog?.addEventListener("click", (e) => {
  if (e.target === els.pulseDialog) els.pulseDialog.close();
});
els.pulseForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.slug) return;
  if (els.pulseError) els.pulseError.hidden = true;
  els.pulseSubmit.disabled = true;
  try {
    const res = await api(`/pulses?space=${encodeURIComponent(state.slug)}`, {
      method: "POST",
      body: {
        category: selectedPulseCategory,
        emoji: els.pulseEmoji?.value.trim() || "⚡",
        text: els.pulseText?.value.trim() || "",
        durationMinutes: Number(els.pulseDuration?.value) || 60,
      },
    });
    if (els.pulseText) els.pulseText.value = "";
    state.pulses = Array.isArray(res.pulses) ? res.pulses : state.pulses;
    renderPulseBar();
    renderPulseDialogList();
    toast("Pulse shared!");
  } catch (error) {
    if (els.pulseError) {
      els.pulseError.textContent = error.message || "Couldn't share Pulse.";
      els.pulseError.hidden = false;
    }
  } finally {
    els.pulseSubmit.disabled = false;
  }
});

/* ---------------- Quick Catch-up */

function updateCatchupBadge(total) {
  if (!els.catchupBadge) return;
  const n = Number(total) || 0;
  els.catchupBadge.textContent = n > 99 ? "99+" : String(n);
  els.catchupBadge.hidden = n <= 0;
}

async function refreshCatchupBadge() {
  if (!currentToken) return;
  try {
    const data = await api("/catchup", { space: "" });
    updateCatchupBadge(data.totalUnread || 0);
  } catch {}
}

async function loadCatchupDialog() {
  if (!els.catchupList) return;
  if (els.catchupSummary) els.catchupSummary.textContent = "Loading unread summary…";
  els.catchupList.replaceChildren();
  try {
    const data = await api("/catchup", { space: "" });
    updateCatchupBadge(data.totalUnread || 0);
    const spaces = Array.isArray(data.spaces) ? data.spaces : [];
    const dms = Array.isArray(data.dms) ? data.dms : [];
    if (!spaces.length && !dms.length) {
      if (els.catchupSummary) els.catchupSummary.textContent = "You're all caught up across all Spaces and DMs.";
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = "No unread messages right now.";
      els.catchupList.append(empty);
      return;
    }
    if (els.catchupSummary) {
      els.catchupSummary.textContent = `${data.totalUnread} unread message${data.totalUnread === 1 ? "" : "s"} (${spaces.length} Space${spaces.length === 1 ? "" : "s"}, ${dms.length} DM${dms.length === 1 ? "" : "s"}). Opening Catch-up does not mark messages read.`;
    }

    for (const sp of spaces) {
      const card = document.createElement("div");
      card.className = "feature-card feature-card--clickable";
      const head = document.createElement("div");
      head.className = "feature-card__head";
      const title = document.createElement("span");
      title.className = "feature-card__title";
      title.textContent = `# ${sp.spaceName}`;
      const badge = document.createElement("span");
      badge.className = "feature-pill";
      badge.textContent = `${sp.unreadCount} unread`;
      head.append(title, badge);

      const meta = document.createElement("div");
      meta.className = "feature-card__meta";
      meta.textContent = sp.recentSenders?.length
        ? `Active: ${sp.recentSenders.join(", ")}`
        : "Unread activity";

      const preview = document.createElement("div");
      preview.className = "feature-card__body";
      if (sp.firstUnread) {
        preview.textContent = `${sp.firstUnread.senderName}: ${sp.firstUnread.body || "(attachment / poll)"}`;
      }

      card.append(head, meta);
      if (preview.textContent) card.append(preview);
      card.addEventListener("click", () => {
        if (sp.firstUnread?.id) {
          jumpToMessage({
            sourceKind: "space",
            spaceSlug: sp.spaceSlug,
            spaceName: sp.spaceName,
            messageId: sp.firstUnread.id,
          });
        } else {
          els.catchupDialog?.close();
          switchSpace({ id: sp.spaceSlug, name: sp.spaceName });
        }
      });
      els.catchupList.append(card);
    }

    for (const dm of dms) {
      const card = document.createElement("div");
      card.className = "feature-card feature-card--clickable";
      const head = document.createElement("div");
      head.className = "feature-card__head";
      const title = document.createElement("span");
      title.className = "feature-card__title";
      title.textContent = `@ ${dm.other?.displayName || dm.other?.username || "Direct Message"}`;
      const badge = document.createElement("span");
      badge.className = "feature-pill";
      badge.textContent = `${dm.unreadCount} unread`;
      head.append(title, badge);

      const preview = document.createElement("div");
      preview.className = "feature-card__body";
      if (dm.firstUnread) {
        preview.textContent = `${dm.firstUnread.senderName}: ${dm.firstUnread.body || "(attachment)"}`;
      }

      card.append(head);
      if (preview.textContent) card.append(preview);
      card.addEventListener("click", () => {
        if (dm.firstUnread?.id) {
          jumpToMessage({
            sourceKind: "dm",
            conversationId: dm.conversationId,
            messageId: dm.firstUnread.id,
          });
        } else if (dm.other?.id) {
          els.catchupDialog?.close();
          openDm(dm.other.id);
        }
      });
      els.catchupList.append(card);
    }
  } catch (error) {
    if (els.catchupSummary) els.catchupSummary.textContent = error.message || "Couldn't load catch-up.";
  }
}

els.navCatchup?.addEventListener("click", () => {
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
  els.catchupDialog?.showModal();
  loadCatchupDialog();
});
els.catchupRefresh?.addEventListener("click", loadCatchupDialog);
els.catchupClose?.addEventListener("click", () => els.catchupDialog?.close());
els.catchupDialog?.addEventListener("click", (e) => {
  if (e.target === els.catchupDialog) els.catchupDialog.close();
});

/* ================================================================
 * PERFORMANCE BOOTSTRAP, THEMES/PREVIEW, DRAFTS, OFFLINE, REMINDERS & EVENTS
 * ================================================================ */

function appendSpaceMessagesFast(addedList) {
  const el = els.messages;
  if (!el || !addedList.length) return;
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
  const nearBottom = distance < 180;
  const prevIdx = state.messages.length - addedList.length - 1;
  let previous = prevIdx >= 0 ? state.messages[prevIdx] : null;
  const frag = document.createDocumentFragment();
  for (const msg of addedList) {
    if (!previous || dayKey(previous.created_at) !== dayKey(msg.created_at)) {
      const day = document.createElement("div");
      day.className = "day";
      day.textContent = dayLabel(msg.created_at);
      frag.append(day);
      previous = null;
    }
    frag.append(messageRow(msg, previous));
    previous = msg;
  }
  el.append(frag);
  const fromSelf = addedList.some((m) => m.user_id && m.user_id === state.user?.id);
  if (nearBottom || fromSelf) {
    el.scrollTop = el.scrollHeight;
    document.getElementById("space-new-msgs-btn")?.classList.add("is-hidden");
  } else {
    document.getElementById("space-new-msgs-btn")?.classList.remove("is-hidden");
  }
}

async function loadBootstrap() {
  try {
    const data = await api("/bootstrap", { space: "" });
    if (data.profile) updateProfileUI(data.profile);
    if (Array.isArray(data.spaces)) {
      state.spaces = data.spaces;
      state.spacesLoaded = true;
      renderAccountMenus();
      renderSidebarSpaces();
    }
    if (data.friends) {
      state.friendData = data.friends;
      renderFriendBadge(data.friends.pending || []);
      renderFriendSidebar(sortFriendsByRecent(data.friends.friends || []));
    }
    if (data.dms) {
      state.dmConversations = normalizeDmConversations(data.dms.conversations || []);
      state.dmRequests = data.dms.requests || [];
      renderDmSidebar();
      renderDmRequests();
    }
    if (data.prefs) {
      state.spacePrefs = new Map(Object.entries(data.prefs.spaces || {}));
      state.friendPrefs = new Map(Object.entries(data.prefs.friends || {}));
      renderSpaceNotifSettings();
      renderSidebarSpaces();
    }
    if (data.catchup) updateCatchupBadge(data.catchup.totalUnread || 0);
  } catch {
    refreshFriends();
    refreshDmConversations();
    loadNotificationPrefs();
    loadSidebarSpaces();
    refreshCatchupBadge();
  }
}

/* ---------------- Appearance Preview & Swatches */

function syncAccentSwatches(accent) {
  const val = accent || "violet";
  els.settingsAccentSwatches?.querySelectorAll(".accent-swatch").forEach((btn) => {
    const active = btn.dataset.accent === val;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-checked", String(active));
  });
}

function updateThemePreview() {
  const box = els.themePreview;
  if (!box) return;
  const rawTheme = els.settingsTheme?.value || state.profile?.theme || "dark";
  const resolved = resolveThemeName(rawTheme);
  const accent = els.settingsAccent?.value || state.profile?.accent || "violet";
  const layout = els.settingsLayout?.value || state.profile?.layout || "comfortable";
  box.dataset.previewTheme = resolved;
  box.dataset.previewAccent = accent;
  box.dataset.previewLayout = layout;
  const pill = box.querySelector(".feature-pill");
  const out = box.querySelector(".theme-preview__bubble--out");
  const accentColors = {
    violet: ["#8b7cff", "139,124,255"],
    ocean: ["#2b8cff", "43,140,255"],
    lavender: ["#a78bfa", "167,139,250"],
    emerald: ["#22c55e", "34,197,94"],
    amber: ["#f59e0b", "245,158,11"],
    rose: ["#f43f5e", "244,63,94"],
  }[accent] || ["#8b7cff", "139,124,255"];
  if (pill) pill.style.background = `rgba(${accentColors[1]}, 0.25)`;
  if (out) {
    out.style.background = `rgba(${accentColors[1]}, 0.25)`;
    out.style.borderColor = `rgba(${accentColors[1]}, 0.5)`;
  }
}

els.settingsTheme?.addEventListener("change", () => {
  updateThemePreview();
  applyAppearance({
    theme: els.settingsTheme.value,
    accent: els.settingsAccent?.value || state.profile?.accent || "violet",
    layout: els.settingsLayout?.value || state.profile?.layout || "comfortable",
  }, { animate: true });
});
els.settingsLayout?.addEventListener("change", () => {
  updateThemePreview();
  applyAppearance({
    theme: els.settingsTheme?.value || state.profile?.theme || "dark",
    accent: els.settingsAccent?.value || state.profile?.accent || "violet",
    layout: els.settingsLayout.value,
  }, { animate: true });
});
els.settingsAccentSwatches?.addEventListener("click", (e) => {
  const btn = e.target.closest(".accent-swatch");
  if (!btn?.dataset.accent) return;
  if (els.settingsAccent) els.settingsAccent.value = btn.dataset.accent;
  syncAccentSwatches(btn.dataset.accent);
  updateThemePreview();
  applyAppearance({
    theme: els.settingsTheme?.value || state.profile?.theme || "dark",
    accent: btn.dataset.accent,
    layout: els.settingsLayout?.value || state.profile?.layout || "comfortable",
  }, { animate: true });
});

/* ---------------- Persistent Automatic Draft Saving */

let draftTimers = new Map();

function draftStorageKey() {
  const acct = accountId() || "anon";
  return `cove.drafts.v1.${acct}`;
}

function readAllDrafts() {
  try {
    const obj = JSON.parse(readStore(draftStorageKey()) || "{}");
    return obj && typeof obj === "object" ? obj : {};
  } catch { return {}; }
}

function writeAllDrafts(mapObj) {
  writeStore(draftStorageKey(), JSON.stringify(mapObj));
}

function readDraft(key) {
  const all = readAllDrafts();
  return typeof all[key] === "string" ? all[key] : "";
}

function clearDraft(key) {
  clearTimeout(draftTimers.get(key));
  draftTimers.delete(key);
  const all = readAllDrafts();
  if (key in all) {
    delete all[key];
    writeAllDrafts(all);
  }
}

function scheduleDraftPersist(key, text) {
  clearTimeout(draftTimers.get(key));
  draftTimers.set(key, setTimeout(() => {
    const all = readAllDrafts();
    const val = String(text || "");
    if (val.trim()) all[key] = val;
    else delete all[key];
    writeAllDrafts(all);
  }, 220));
}

function activeSpaceDraftKey() {
  if (!state.slug) return "";
  return state.activeTempConv ? `temp:${state.activeTempConv.id}` : `space:${state.slug}`;
}

function saveSpaceDraft(immediate = false) {
  const key = activeSpaceDraftKey();
  if (!key) return;
  const val = els.composerInput?.value || "";
  if (immediate) {
    clearTimeout(draftTimers.get(key));
    draftTimers.delete(key);
    const all = readAllDrafts();
    if (val.trim()) all[key] = val;
    else delete all[key];
    writeAllDrafts(all);
  } else {
    scheduleDraftPersist(key, val);
  }
  updateDraftClearButtons();
}

function restoreSpaceDraft() {
  const key = activeSpaceDraftKey();
  if (!key || !els.composerInput) return;
  els.composerInput.value = readDraft(key);
  autosize();
  updateDraftClearButtons();
}

function clearSpaceDraft() {
  const key = activeSpaceDraftKey();
  if (key) clearDraft(key);
  updateDraftClearButtons();
}

function updateDraftClearButtons() {
  if (els.draftClearBtn) {
    els.draftClearBtn.classList.toggle("is-hidden", !(els.composerInput?.value || "").trim());
  }
  if (els.dmDraftClearBtn) {
    els.dmDraftClearBtn.classList.toggle("is-hidden", !(els.dmInput?.value || "").trim());
  }
}

els.draftClearBtn?.addEventListener("click", () => {
  if (els.composerInput) els.composerInput.value = "";
  autosize();
  clearSpaceDraft();
  clearOutgoingTyping();
});

els.dmDraftClearBtn?.addEventListener("click", () => {
  if (els.dmInput) els.dmInput.value = "";
  autosizeDm();
  if (state.dm.conversationId) {
    state.dm.drafts.delete(state.dm.conversationId);
    clearDraft(`dm:${state.dm.conversationId}`);
  }
  updateDraftClearButtons();
  clearOutgoingTyping();
});

window.addEventListener("pagehide", () => {
  const sk = activeSpaceDraftKey();
  if (sk && els.composerInput) {
    const all = readAllDrafts();
    if (els.composerInput.value.trim()) all[sk] = els.composerInput.value;
    else delete all[sk];
    writeAllDrafts(all);
  }
  if (state.dm.conversationId && els.dmInput) {
    const dk = `dm:${state.dm.conversationId}`;
    const all = readAllDrafts();
    if (els.dmInput.value.trim()) all[dk] = els.dmInput.value;
    else delete all[dk];
    writeAllDrafts(all);
  }
});

/* ---------------- Offline & Unstable-Network Recovery */

function updateNetworkStatus(status) {
  const banner = els.netBanner;
  const label = els.netBannerText;
  if (!banner || !label) return;
  if (status === "online") {
    banner.classList.add("is-hidden");
    banner.classList.remove("is-reconnecting");
    return;
  }
  banner.classList.remove("is-hidden");
  banner.classList.toggle("is-reconnecting", status === "reconnecting");
  label.textContent = status === "offline"
    ? "Offline — unsent drafts stay saved locally. Failed messages can be retried."
    : "Connection unstable — trying to reconnect…";
}

async function retryNetworkFailedMessages() {
  if (navigator.onLine === false) return;
  const failedSpace = (state.pendingMessages || []).filter((m) => m.pendingStatus === "failed" && m.networkFailed);
  for (const m of failedSpace) retryMessage(m.tempId);
  const failedDm = (state.dm.pending || []).filter((m) => m.pendingStatus === "failed" && m.networkFailed);
  for (const m of failedDm) retryDm(m);
}

window.addEventListener("offline", () => updateNetworkStatus("offline"));
window.addEventListener("online", () => {
  updateNetworkStatus("reconnecting");
  refresh().catch(() => undefined);
  startStream();
  if (state.dm.conversationId) {
    loadDmInitial().catch(() => undefined);
    startDmStream();
  }
  retryNetworkFailedMessages();
});
els.netRetryBtn?.addEventListener("click", () => {
  updateNetworkStatus("reconnecting");
  refresh().then(() => updateNetworkStatus("online")).catch(() => updateNetworkStatus("offline"));
  retryNetworkFailedMessages();
});

/* ---------------- Message Reminders */

let pendingReminderSource = null;

function formatLocalDatetimeInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function openCreateReminderDialog(src) {
  pendingReminderSource = src;
  if (els.remCreatePreview) els.remCreatePreview.textContent = String(src.preview || "").slice(0, 120);
  if (els.remCreateNote) els.remCreateNote.value = "";
  if (els.remCreateAt) els.remCreateAt.value = formatLocalDatetimeInput(Date.now() + 60 * 60_000);
  els.remPresets?.querySelectorAll(".type-chip").forEach((c) => c.classList.toggle("is-active", c.dataset.mins === "60"));
  els.reminderCreateDialog?.showModal();
}

els.remPresets?.addEventListener("click", (e) => {
  const btn = e.target.closest(".type-chip");
  if (!btn?.dataset.mins) return;
  const mins = Number(btn.dataset.mins);
  els.remPresets.querySelectorAll(".type-chip").forEach((c) => c.classList.toggle("is-active", c === btn));
  if (els.remCreateAt) els.remCreateAt.value = formatLocalDatetimeInput(Date.now() + mins * 60_000);
});
els.remCreateClose?.addEventListener("click", () => els.reminderCreateDialog?.close());
els.reminderCreateDialog?.addEventListener("click", (e) => {
  if (e.target === els.reminderCreateDialog) els.reminderCreateDialog.close();
});
els.remCreateForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!pendingReminderSource) return;
  const ms = new Date(els.remCreateAt?.value || "").getTime();
  if (!Number.isFinite(ms)) {
    toast("Pick a valid reminder date & time.");
    return;
  }
  els.remCreateSubmit.disabled = true;
  try {
    await api("/reminders", {
      method: "POST",
      body: {
        ...pendingReminderSource,
        remindAt: ms,
        note: els.remCreateNote?.value.trim() || "",
      },
      space: "",
    });
    els.reminderCreateDialog?.close();
    toast("Reminder scheduled!");
    refreshRemindersList(false);
  } catch (error) {
    toast(error.message || "Couldn't create reminder.");
  } finally {
    els.remCreateSubmit.disabled = false;
  }
});

async function refreshRemindersList(render = true) {
  try {
    const data = await api("/reminders", { space: "" });
    const due = Number(data.dueCount) || 0;
    if (els.remindersBadge) {
      els.remindersBadge.textContent = due > 99 ? "99+" : String(due);
      els.remindersBadge.hidden = due <= 0;
    }
    if (!render || !els.remindersList) return;
    const list = Array.isArray(data.reminders) ? data.reminders : [];
    els.remindersList.replaceChildren();
    if (els.remindersStatus) {
      els.remindersStatus.textContent = list.length
        ? `${list.length} reminder${list.length === 1 ? "" : "s"}${due ? ` (${due} due now)` : ""}.`
        : "No reminders yet. Long-press or right-click any message → Remind me.";
    }
    for (const r of list) {
      const card = document.createElement("div");
      card.className = "feature-card";
      const head = document.createElement("div");
      head.className = "feature-card__head";
      const title = document.createElement("span");
      title.className = "feature-card__title";
      title.textContent = r.due ? `🔔 Due · ${new Date(r.remindAt).toLocaleString()}` : `⏰ ${new Date(r.remindAt).toLocaleString()}`;
      const meta = document.createElement("span");
      meta.className = "feature-card__meta";
      meta.textContent = r.completedAt ? "Done" : (r.sourceKind === "dm" ? "DM" : `#${r.spaceName || r.spaceSlug || "Space"}`);
      head.append(title, meta);

      const body = document.createElement("div");
      body.className = "feature-card__body";
      body.textContent = r.unavailable
        ? "Original message is unavailable."
        : `${r.senderName ? r.senderName + ": " : ""}${r.body || "(attachment)"}${r.note ? " — Note: " + r.note : ""}`;

      const actions = document.createElement("div");
      actions.className = "feature-card__actions";
      if (!r.unavailable) {
        const jump = button("Jump to message", "btn btn--ghost btn--small", () => {
          els.remindersDialog?.close();
          jumpToMessage(r);
        });
        actions.append(jump);
      }
      const toggleDone = button(r.completedAt ? "Reopen" : "Mark done", "btn btn--ghost btn--small", async () => {
        await api(`/reminders/${r.id}`, { method: "PATCH", body: { completed: !r.completedAt }, space: "" });
        refreshRemindersList(true);
      });
      const del = button("Delete", "btn btn--ghost btn--small btn--danger-ghost", async () => {
        await api(`/reminders/${r.id}`, { method: "DELETE", space: "" });
        refreshRemindersList(true);
      });
      actions.append(toggleDone, del);
      card.append(head, body, actions);
      els.remindersList.append(card);
    }
  } catch {}
}

els.navReminders?.addEventListener("click", () => {
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
  els.remindersDialog?.showModal();
  refreshRemindersList(true);
});
els.remindersClose?.addEventListener("click", () => els.remindersDialog?.close());
els.remindersDialog?.addEventListener("click", (e) => {
  if (e.target === els.remindersDialog) els.remindersDialog.close();
});

/* ---------------- Scheduled Messages */

let scheduledEditId = null;

function scheduledTargetLabel(row) {
  if (row.target_kind === "dm") {
    const conv = (state.dmConversations || []).find((c) => Number(c.id) === Number(row.conversation_id));
    const name = conv?.other?.displayName || conv?.other?.username;
    return name ? `DM · ${name}` : `DM · #${row.conversation_id}`;
  }
  return `#${row.space_slug || "Space"}`;
}

function toLocalInputValue(ms) {
  const d = new Date(Number(ms));
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function openScheduledEdit(row) {
  scheduledEditId = Number(row.id);
  if (els.scheduledEditMeta) {
    els.scheduledEditMeta.textContent = `${scheduledTargetLabel(row)} · sends ${new Date(Number(row.deliver_at)).toLocaleString()}`;
  }
  if (els.scheduledEditBody) els.scheduledEditBody.value = row.body || "";
  if (els.scheduledEditAt) els.scheduledEditAt.value = toLocalInputValue(row.deliver_at);
  if (els.scheduledEditError) els.scheduledEditError.hidden = true;
  els.scheduledEditDialog?.showModal();
}

async function refreshScheduledList(render = true) {
  if (!els.scheduledList) return;
  if (state.guestToken) {
    if (render) {
      els.scheduledList.replaceChildren();
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Guests cannot schedule messages. Sign in to use this feature.";
      els.scheduledList.append(p);
      if (els.scheduledStatus) els.scheduledStatus.textContent = "Sign in to schedule messages.";
    }
    return;
  }
  try {
    const data = await api("/scheduled-messages", { space: "" });
    const list = Array.isArray(data.scheduled) ? data.scheduled : [];
    if (!render) return;
    els.scheduledList.replaceChildren();
    if (els.scheduledStatus) {
      els.scheduledStatus.textContent = list.length
        ? `${list.length} scheduled message${list.length === 1 ? "" : "s"}.`
        : "No scheduled messages yet.";
    }
    if (!list.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Type a message, then click the ⏰ button in the composer to schedule it.";
      els.scheduledList.append(p);
      return;
    }
    for (const row of list) {
      const card = document.createElement("div");
      card.className = "feature-card";
      const head = document.createElement("div");
      head.className = "feature-card__head";
      const title = document.createElement("span");
      title.className = "feature-card__title";
      title.textContent = `📮 ${new Date(Number(row.deliver_at)).toLocaleString()}`;
      const meta = document.createElement("span");
      meta.className = "feature-card__meta";
      const status = String(row.status || "pending");
      meta.textContent = `${scheduledTargetLabel(row)}${status === "pending" ? "" : ` · ${status}`}${row.error_text ? ` · ${row.error_text}` : ""}`;
      head.append(title, meta);

      const body = document.createElement("div");
      body.className = "feature-card__body";
      body.textContent = row.body || "(attachment only)";

      const actions = document.createElement("div");
      actions.className = "feature-card__actions";
      if (status === "pending") {
        const edit = button("Edit", "btn btn--ghost btn--small", () => openScheduledEdit(row));
        const cancel = button("Cancel message", "btn btn--ghost btn--small btn--danger-ghost", async () => {
          if (!window.confirm("Cancel this scheduled message?")) return;
          try {
            await api(`/scheduled-messages/${row.id}`, { method: "DELETE", space: "" });
            toast("Scheduled message cancelled.");
            refreshScheduledList(true);
          } catch (error) {
            toast(error.message || "Couldn't cancel scheduled message.");
          }
        });
        actions.append(edit, cancel);
      }
      card.append(head, body, actions);
      els.scheduledList.append(card);
    }
  } catch (error) {
    if (els.scheduledStatus) els.scheduledStatus.textContent = error.message || "Couldn't load scheduled messages.";
  }
}

els.navScheduled?.addEventListener("click", () => {
  if (PHONE_LAYOUT.matches) setSidebarOpen(false);
  els.scheduledDialog?.showModal();
  refreshScheduledList(true);
});
els.scheduledClose?.addEventListener("click", () => els.scheduledDialog?.close());
els.scheduledDialog?.addEventListener("click", (e) => {
  if (e.target === els.scheduledDialog) els.scheduledDialog.close();
});
els.scheduledEditClose?.addEventListener("click", () => els.scheduledEditDialog?.close());
els.scheduledEditCancel?.addEventListener("click", () => els.scheduledEditDialog?.close());
els.scheduledEditDialog?.addEventListener("click", (e) => {
  if (e.target === els.scheduledEditDialog) els.scheduledEditDialog.close();
});

els.scheduledEditForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!scheduledEditId) return;
  const text = (els.scheduledEditBody?.value || "").trim();
  const at = els.scheduledEditAt?.value ? new Date(els.scheduledEditAt.value).getTime() : NaN;
  if (els.scheduledEditError) els.scheduledEditError.hidden = true;
  if (!text) {
    els.scheduledEditError.textContent = "Message text is required.";
    els.scheduledEditError.hidden = false;
    return;
  }
  if (!Number.isFinite(at)) {
    els.scheduledEditError.textContent = "Choose a valid date and time.";
    els.scheduledEditError.hidden = false;
    return;
  }
  els.scheduledEditSubmit.disabled = true;
  try {
    await api(`/scheduled-messages/${scheduledEditId}`, {
      method: "PATCH",
      space: "",
      body: { body: text, deliverAt: at },
    });
    els.scheduledEditDialog?.close();
    toast("Scheduled message updated.");
    refreshScheduledList(true);
  } catch (error) {
    els.scheduledEditError.textContent = error.message || "Couldn't update scheduled message.";
    els.scheduledEditError.hidden = false;
  } finally {
    els.scheduledEditSubmit.disabled = false;
  }
});

/* ---------------- Space Events & Shared Schedule */

async function refreshSpaceEvents() {
  if (!state.slug || !els.eventsList) return;
  try {
    const data = await api(`/events-schedule?space=${encodeURIComponent(state.slug)}`);
    state.events = Array.isArray(data.events) ? data.events : [];
    renderSpaceEventsList();
  } catch (error) {
    toast(error.message || "Couldn't load events.");
  }
}

function renderSpaceEventsList() {
  const listEl = els.eventsList;
  if (!listEl) return;
  listEl.replaceChildren();
  const events = state.events || [];
  if (!events.length) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "No upcoming events in this space yet.";
    listEl.append(p);
    return;
  }
  const mod = state.user && (state.user.role === "owner" || state.user.role === "admin");
  for (const ev of events) {
    const card = document.createElement("div");
    card.className = "feature-card";
    const head = document.createElement("div");
    head.className = "feature-card__head";
    const title = document.createElement("span");
    title.className = "feature-card__title";
    title.textContent = `📅 ${ev.title}`;
    const when = document.createElement("span");
    when.className = "feature-card__meta";
    when.textContent = new Date(ev.startsAt).toLocaleString();
    head.append(title, when);
    card.append(head);

    if (ev.location || ev.description) {
      const detail = document.createElement("div");
      detail.className = "feature-card__body";
      detail.textContent = [ev.location ? `📍 ${ev.location}` : "", ev.description || ""].filter(Boolean).join(" — ");
      card.append(detail);
    }
    const meta = document.createElement("div");
    meta.className = "feature-card__meta";
    meta.textContent = `By ${ev.creatorName} · ${ev.goingCount} going · ${ev.maybeCount} maybe`;
    card.append(meta);

    const actions = document.createElement("div");
    actions.className = "feature-card__actions";
    for (const [st, label] of [["going", "Going"], ["maybe", "Maybe"], ["cant", "Can't go"]]) {
      const btn = button(label, `btn btn--small ${ev.myRsvp === st ? "btn--primary" : "btn--ghost"}`, async () => {
        try {
          const res = await api(`/events-schedule/${ev.id}/rsvp?space=${encodeURIComponent(state.slug)}`, {
            method: "POST",
            body: { status: ev.myRsvp === st ? "none" : st },
          });
          if (Array.isArray(res.events)) {
            state.events = res.events;
            renderSpaceEventsList();
          }
        } catch (err) { toast(err.message); }
      });
      actions.append(btn);
    }
    if (ev.mine || mod) {
      const cancelBtn = button("Cancel", "btn btn--ghost btn--small btn--danger-ghost", async () => {
        await api(`/events-schedule/${ev.id}?space=${encodeURIComponent(state.slug)}`, { method: "DELETE" });
        state.events = state.events.filter((x) => x.id !== ev.id);
        renderSpaceEventsList();
      });
      actions.append(cancelBtn);
    }
    card.append(actions);
    listEl.append(card);
  }
}

els.eventsBtn?.addEventListener("click", () => {
  if (!state.slug) return;
  if (els.eventsError) els.eventsError.hidden = true;
  if (els.eventsStarts && !els.eventsStarts.value) {
    els.eventsStarts.value = formatLocalDatetimeInput(Date.now() + 2 * 3600_000);
  }
  els.eventsDialog?.showModal();
  refreshSpaceEvents();
});
els.eventsClose?.addEventListener("click", () => els.eventsDialog?.close());
els.eventsDialog?.addEventListener("click", (e) => {
  if (e.target === els.eventsDialog) els.eventsDialog.close();
});
els.eventsForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.slug) return;
  if (els.eventsError) els.eventsError.hidden = true;
  els.eventsSubmit.disabled = true;
  try {
    const startsAt = new Date(els.eventsStarts?.value || "").getTime();
    const res = await api(`/events-schedule?space=${encodeURIComponent(state.slug)}`, {
      method: "POST",
      body: {
        title: els.eventsTitle?.value.trim() || "",
        startsAt,
        location: els.eventsLocation?.value.trim() || "",
        description: els.eventsDesc?.value.trim() || "",
      },
    });
    if (els.eventsTitle) els.eventsTitle.value = "";
    if (els.eventsLocation) els.eventsLocation.value = "";
    if (els.eventsDesc) els.eventsDesc.value = "";
    if (Array.isArray(res.events)) {
      state.events = res.events;
      renderSpaceEventsList();
    }
    toast("Space event scheduled!");
  } catch (error) {
    if (els.eventsError) {
      els.eventsError.textContent = error.message || "Couldn't schedule event.";
      els.eventsError.hidden = false;
    }
  } finally {
    els.eventsSubmit.disabled = false;
  }
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

/* friend request badge: check on focus and every 30s while the app is open */
setInterval(() => {
  if (!document.hidden && state.space) {
    refreshFriends();
    loadSidebarSpaces();
  }
}, 30000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.space) refreshFriends();
});

boot();

/* ---------------- Scroll pinning & New Messages pill ---------------- */
(() => {
  const spaceBtn = document.getElementById("space-new-msgs-btn");
  const dmBtn = document.getElementById("dm-new-msgs-btn");

  spaceBtn?.addEventListener("click", () => {
    spaceBtn.classList.add("is-hidden");
    scrollThreadToBottom();
  });
  dmBtn?.addEventListener("click", () => {
    dmBtn.classList.add("is-hidden");
    if (els.dmMessages) {
      els.dmMessages.scrollTop = els.dmMessages.scrollHeight;
    }
  });

  els.messages?.addEventListener("scroll", () => {
    const el = els.messages;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
      spaceBtn?.classList.add("is-hidden");
    }
  }, { passive: true });

  els.dmMessages?.addEventListener("scroll", () => {
    const el = els.dmMessages;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
      dmBtn?.classList.add("is-hidden");
    }
  }, { passive: true });

  els.messages?.addEventListener("load", () => {
    const el = els.messages;
    if (Date.now() < (state.pinSpaceBottomUntil || 0)) {
      el.scrollTop = el.scrollHeight;
    }
  }, true);

  els.dmMessages?.addEventListener("load", () => {
    const el = els.dmMessages;
    if (Date.now() < (state.pinDmBottomUntil || 0)) {
      el.scrollTop = el.scrollHeight;
    }
  }, true);
})();

/* ---------------- Guest Mode (Web) ---------------- */
(() => {
  const guestBtn = document.getElementById("auth-guest-btn");
  const guestPanel = document.getElementById("guest-panel");
  const authForm = document.getElementById("auth-form");
  const guestBackBtn = document.getElementById("guest-back-btn");
  const guestSpaceInput = document.getElementById("guest-space-input");
  const guestNameInput = document.getElementById("guest-name-input");
  const guestErr = document.getElementById("guest-error");
  let guestHeartbeatTimer = null;

  function showGuestPanel(show) {
    if (!guestPanel || !authForm) return;
    authForm.classList.toggle("is-hidden", show);
    guestPanel.classList.toggle("is-hidden", !show);
    if (guestErr) guestErr.hidden = true;
    if (show) guestSpaceInput?.focus();
  }

  guestBtn?.addEventListener("click", () => showGuestPanel(true));
  guestBackBtn?.addEventListener("click", () => showGuestPanel(false));

  const guestLeaveBtn = document.getElementById("guest-leave-btn");
  guestLeaveBtn?.addEventListener("click", async () => {
    if (!state.guestToken) return;
    guestLeaveBtn.disabled = true;
    guestLeaveBtn.textContent = "Leaving…";
    try {
      await api("/guest/logout", { method: "POST", space: "", body: { token: state.guestToken } });
    } catch { /* the session may already be over */ }
    state.guestToken = "";
    state.guest = null;
    try { sessionStorage.removeItem("cove_guest_session"); } catch { /* ignore */ }
    location.replace("/");
  });

  function stopGuestHeartbeat() {
    if (guestHeartbeatTimer) {
      clearInterval(guestHeartbeatTimer);
      guestHeartbeatTimer = null;
    }
  }

  async function startGuestSession(data) {
    state.guestToken = data.token;
    state.guest = data.guest;
    try { sessionStorage.setItem("cove_guest_session", JSON.stringify(data)); } catch {}
    stopGuestHeartbeat();
    guestHeartbeatTimer = setInterval(() => {
      if (!state.guestToken) return stopGuestHeartbeat();
      api("/guest/heartbeat", { method: "POST", space: "" }).catch(() => {});
    }, 30000);
    await enterApp(data.member, data.space);
  }

  window.addEventListener("pagehide", () => {
    if (state.guestToken && navigator.sendBeacon) {
      navigator.sendBeacon("/api/guest/logout", JSON.stringify({ token: state.guestToken }));
    }
  });

  guestPanel?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (guestErr) guestErr.hidden = true;
    const spaceId = (guestSpaceInput?.value || "").trim();
    const displayName = (guestNameInput?.value || "").trim();
    if (!spaceId || !displayName) {
      if (guestErr) {
        guestErr.textContent = "Enter both a Space ID and a Display Name.";
        guestErr.hidden = false;
      }
      return;
    }
    try {
      const data = await api("/guest/join", {
        method: "POST",
        space: "",
        auth: false,
        body: { spaceId, displayName },
      });
      await startGuestSession(data);
    } catch (err) {
      if (guestErr) {
        guestErr.textContent = err.message || "Could not join space as guest.";
        guestErr.hidden = false;
      }
    }
  });
})();

/* ---------------- Voice Messages & Scheduled Messages (Web) ---------------- */
(() => {
  const MAX_VOICE_MS = 5 * 60 * 1000;
  const MAX_VOICE_BYTES = 10 * 1024 * 1024;
  let activeRecorder = null;
  let activeStream = null;

  function pickAudioMime() {
    const candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
    for (const m of candidates) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
    }
    return "";
  }

  async function recordAndSendVoice(targetKind) {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      toast("Voice recording is not supported in this browser.");
      return;
    }
    if (activeRecorder && activeRecorder.state === "recording") {
      activeRecorder.stop();
      return;
    }
    try {
      activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast("Microphone permission denied.");
      return;
    }
    const mime = pickAudioMime();
    const chunks = [];
    const startedAt = Date.now();
    activeRecorder = mime ? new MediaRecorder(activeStream, { mimeType: mime }) : new MediaRecorder(activeStream);
    activeRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    activeRecorder.onstop = async () => {
      activeStream?.getTracks().forEach((t) => t.stop());
      const durationMs = Date.now() - startedAt;
      const blob = new Blob(chunks, { type: activeRecorder.mimeType || "audio/webm" });
      if (!blob.size || blob.size > MAX_VOICE_BYTES) {
        toast("Voice message is empty or exceeds 10 MB.");
        return;
      }
      if (!window.confirm(`Send ${Math.max(1, Math.round(durationMs / 1000))}s voice message? (Cancel to discard)`)) {
        return;
      }
      try {
        const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: blob.type });
        if (state.guestToken) {
          toast("Guests cannot send voice messages.");
          return;
        }
        const token = await currentToken();
        const uploadUrl = targetKind === "dm"
          ? "/api/me/dm-files"
          : `/api/files?space=${encodeURIComponent(state.slug)}`;
        const upRes = await fetch(uploadUrl, {
          method: "POST",
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            "content-type": file.type || "application/octet-stream",
            "x-file-name": encodeURIComponent(file.name),
          },
          body: file,
          credentials: "same-origin",
        });
        const upData = await upRes.json().catch(() => null);
        if (!upRes.ok) throw new Error(upData?.error || "Upload failed.");
        const uploaded = upData?.file || {};
        const media = [{
          kind: "audio",
          key: uploaded.key,
          url: uploaded.url,
          name: uploaded.name || file.name,
          size: uploaded.size || file.size,
          type: uploaded.type || file.type,
          durationMs,
        }];
        if (targetKind === "dm") {
          await api(`/dms/${state.dm.conversationId}/messages`, {
            method: "POST",
            space: "",
            body: { body: "", media },
          });
        } else {
          await sendMessagePayload("", media, state.replyTo);
        }
      } catch (err) {
        toast(err.message || "Could not send voice message.");
      }
    };
    activeRecorder.start();
    toast("Recording voice… Click 🎤 again to stop.");
    setTimeout(() => {
      if (activeRecorder && activeRecorder.state === "recording") activeRecorder.stop();
    }, MAX_VOICE_MS);
  }

  document.getElementById("space-voice-btn")?.addEventListener("click", () => recordAndSendVoice("space"));
  document.getElementById("dm-voice-btn")?.addEventListener("click", () => recordAndSendVoice("dm"));

  async function scheduleCurrentMessage(targetKind) {
    if (state.guestToken) {
      toast("Guests cannot schedule messages.");
      return;
    }
    const input = targetKind === "dm" ? els.dmInput : els.composerInput;
    const text = (input?.value || "").trim();
    if (!text) {
      toast("Type a message first, then click ⏰ to schedule it.");
      return;
    }
    const minsStr = window.prompt("Deliver in how many minutes? (Note: background cron runs every 15 minutes)", "30");
    if (!minsStr) return;
    const mins = Number(minsStr);
    if (!Number.isFinite(mins) || mins < 1) {
      toast("Enter a valid number of minutes.");
      return;
    }
    try {
      await api("/scheduled-messages", {
        method: "POST",
        space: "",
        body: {
          targetKind,
          spaceId: targetKind === "space" ? state.slug : undefined,
          conversationId: targetKind === "dm" ? state.dm.conversationId : undefined,
          body: text,
          deliverAt: Date.now() + mins * 60 * 1000,
        },
      });
      if (input) input.value = "";
      toast(`Message scheduled (~${mins} min; 15-min cron precision).`);
    } catch (err) {
      toast(err.message || "Could not schedule message.");
    }
  }

  document.getElementById("space-schedule-btn")?.addEventListener("click", () => scheduleCurrentMessage("space"));
  document.getElementById("dm-schedule-btn")?.addEventListener("click", () => scheduleCurrentMessage("dm"));
})();
