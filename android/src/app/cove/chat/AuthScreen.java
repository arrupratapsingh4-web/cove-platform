package app.cove.chat;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.graphics.Typeface;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** Email + password sign-in and sign-up against Supabase Auth. */
final class AuthScreen {

    private final MainActivity a;
    private final boolean adding;
    private boolean signUp = false;

    private EditText emailField;
    private EditText passwordField;
    private EditText confirmField;
    private EditText usernameField;
    private CheckBox rememberBox;
    private TextView submit;
    private TextView switchMode;
    private TextView serverNote;
    private TextView error;
    private TextView title;
    private TextView subtitle;

    AuthScreen(MainActivity activity) {
        this(activity, false);
    }

    AuthScreen(MainActivity activity, boolean addingAccount) {
        this.a = activity;
        this.adding = addingAccount;
    }

    View build() {
        ScrollView scroll = new ScrollView(a);
        scroll.setBackgroundColor(Ui.BG);
        scroll.setFillViewport(true);

        LinearLayout root = Ui.col(a);
        Ui.pad(root, a, 26, 56, 26, 40);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        scroll.addView(root, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView mark = Ui.bold(a, "C", 26f, Ui.BG);
        mark.setGravity(Gravity.CENTER);
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        mark.setBackground(Ui.round(Ui.ACCENT, Ui.dp(a, 18)));
        LinearLayout.LayoutParams markParams = new LinearLayout.LayoutParams(Ui.dp(a, 56), Ui.dp(a, 56));
        markParams.bottomMargin = Ui.dp(a, 20);
        root.addView(mark, markParams);

        title = Ui.bold(a, adding ? "Add an account" : "Welcome back", 26f, Ui.TEXT);
        title.setGravity(Gravity.CENTER);
        root.addView(title);

        subtitle = Ui.text(a, adding
                ? "Sign in to another account. Your saved accounts stay signed in."
                : "Sign in to your spaces, friends and messages.", 14f, Ui.MUTED);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setPadding(0, Ui.dp(a, 6), 0, Ui.dp(a, 26));
        root.addView(subtitle);

        emailField = Ui.input(a, "Email");
        emailField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        emailField.setSingleLine(true);
        root.addView(emailField, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        passwordField = Ui.input(a, "Password");
        passwordField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passwordField.setSingleLine(true);
        LinearLayout.LayoutParams passParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        passParams.topMargin = Ui.dp(a, 10);
        root.addView(passwordField, passParams);

        confirmField = Ui.input(a, "Confirm password");
        confirmField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        confirmField.setSingleLine(true);
        confirmField.setVisibility(View.GONE);
        LinearLayout.LayoutParams confirmParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        confirmParams.topMargin = Ui.dp(a, 10);
        root.addView(confirmField, confirmParams);

        usernameField = Ui.input(a, "Username (optional, 3-20 lowercase/digits/_)");
        usernameField.setSingleLine(true);
        usernameField.setVisibility(View.GONE);
        LinearLayout.LayoutParams userParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        userParams.topMargin = Ui.dp(a, 10);
        root.addView(usernameField, userParams);

        rememberBox = new CheckBox(a);
        rememberBox.setText("Remember me on this device");
        rememberBox.setTextColor(Ui.MUTED);
        rememberBox.setTextSize(13f);
        rememberBox.setChecked(true);
        LinearLayout.LayoutParams rememberParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rememberParams.topMargin = Ui.dp(a, 10);
        root.addView(rememberBox, rememberParams);

        error = Ui.text(a, "", 13f, Ui.DANGER);
        error.setPadding(0, Ui.dp(a, 10), 0, 0);
        root.addView(error);

        submit = Ui.button(a, adding ? "Log in" : "Log in", Ui.ACCENT, Ui.ON_ACCENT);
        LinearLayout.LayoutParams submitParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        submitParams.topMargin = Ui.dp(a, 18);
        root.addView(submit, submitParams);
        submit.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                submit();
            }
        });

        TextView guestBtn = Ui.button(a, "Continue as Guest", Ui.PANEL, Ui.TEXT);
        LinearLayout.LayoutParams guestParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        guestParams.topMargin = Ui.dp(a, 10);
        root.addView(guestBtn, guestParams);
        guestBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                openGuestDialog();
            }
        });

        LinearLayout recoveryRow = Ui.row(a);
        recoveryRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams recParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        recParams.topMargin = Ui.dp(a, 8);
        root.addView(recoveryRow, recParams);

        TextView forgot = Ui.text(a, "Forgot password?", 12.5f, Ui.MUTED);
        forgot.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(forgot, a);
        forgot.setPadding(Ui.dp(a, 10), Ui.dp(a, 8), Ui.dp(a, 10), Ui.dp(a, 8));
        forgot.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                sendRecovery();
            }
        });
        recoveryRow.addView(forgot);

        TextView resend = Ui.text(a, "Resend verification", 12.5f, Ui.MUTED);
        resend.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(resend, a);
        resend.setPadding(Ui.dp(a, 10), Ui.dp(a, 8), Ui.dp(a, 10), Ui.dp(a, 8));
        resend.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                resendConfirmation();
            }
        });
        recoveryRow.addView(resend);

        switchMode = Ui.text(a, "New here? Create an account", 14f, Ui.ACCENT);
        switchMode.setGravity(Gravity.CENTER);
        switchMode.setMinimumHeight(Ui.dp(a, 48));
        switchMode.setClickable(true);
        switchMode.setFocusable(true);
        switchMode.setPadding(Ui.dp(a, 12), Ui.dp(a, 14), Ui.dp(a, 12), Ui.dp(a, 10));
        switchMode.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                signUp = !signUp;
                applyMode();
            }
        });
        root.addView(switchMode);

        serverNote = Ui.text(a, "Server: " + a.session.baseUrl + " · Change", 12f, Ui.MUTED);
        serverNote.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(serverNote, a);
        serverNote.setPadding(Ui.dp(a, 10), Ui.dp(a, 6), Ui.dp(a, 10), Ui.dp(a, 6));
        serverNote.setContentDescription("Configure Cove server URL");
        serverNote.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { openServerDialog(); }
        });
        root.addView(serverNote);

        if (adding) {
            TextView cancel = Ui.text(a, "Cancel and go back", 14f, Ui.MUTED);
            cancel.setGravity(Gravity.CENTER);
            cancel.setMinimumHeight(Ui.dp(a, 48));
            cancel.setClickable(true);
            cancel.setFocusable(true);
            cancel.setPadding(Ui.dp(a, 12), Ui.dp(a, 12), Ui.dp(a, 12), Ui.dp(a, 12));
            cancel.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    a.cancelAddAccount();
                }
            });
            root.addView(cancel);
        }

        return scroll;
    }

    private void applyMode() {
        title.setText(signUp ? "Create your account" : (adding ? "Add an account" : "Welcome back"));
        subtitle.setText(signUp
                ? "One account works across every space you join."
                : (adding
                    ? "Sign in to another account. Your saved accounts stay signed in."
                    : "Sign in to your spaces, friends and messages."));
        if (confirmField != null) confirmField.setVisibility(signUp ? View.VISIBLE : View.GONE);
        if (usernameField != null) usernameField.setVisibility(signUp ? View.VISIBLE : View.GONE);
        submit.setText(signUp ? "Create account" : "Log in");
        switchMode.setText(signUp ? "Already have an account? Log in" : "New here? Create an account");
        error.setText("");
    }

    private void openServerDialog() {
        final EditText urlInput = Ui.input(a, "https://...");
        urlInput.setSingleLine(true);
        urlInput.setText(a.session.baseUrl);
        urlInput.setSelection(a.session.baseUrl.length());
        new AlertDialog.Builder(a)
                .setTitle("Cove server URL")
                .setView(urlInput)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        String next = urlInput.getText().toString().trim();
                        if (next.length() > 0 && !next.startsWith("https://") && !next.startsWith("http://")) {
                            a.toast("Server URL must start with https:// or http://");
                            return;
                        }
                        a.session.setBaseUrl(a, next);
                        if (serverNote != null) serverNote.setText("Server: " + a.session.baseUrl + " · Change");
                        a.toast("Server updated.");
                    }
                })
                .setNeutralButton("Use Preview default", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        a.session.setBaseUrl(a, "");
                        if (serverNote != null) serverNote.setText("Server: " + a.session.baseUrl + " · Change");
                        a.toast("Reset to Preview server.");
                    }
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void submit() {
        final String email = emailField.getText().toString().trim();
        final String password = passwordField.getText().toString();
        final String desiredUsername = usernameField == null
                ? "" : usernameField.getText().toString().trim().toLowerCase();
        error.setText("");

        if (email.length() == 0 || email.indexOf('@') < 1) {
            error.setText("Enter your email address.");
            return;
        }
        if (password.length() < 6) {
            error.setText("Your password needs at least 6 characters.");
            return;
        }
        if (signUp && confirmField != null && !password.equals(confirmField.getText().toString())) {
            error.setText("Passwords do not match.");
            return;
        }
        if (signUp && desiredUsername.length() > 0 && !desiredUsername.matches("^[a-z0-9_]{3,20}$")) {
            error.setText("Username must be 3-20 lowercase letters, numbers, or _.");
            return;
        }

        submit.setEnabled(false);
        submit.setText(signUp ? "Creating…" : "Signing in…");

        Api.Done done = new Api.Done() {
            public void ok(JSONObject body) {
                if (signUp && desiredUsername.length() >= 3) {
                    JSONObject p = new JSONObject();
                    try { p.put("username", desiredUsername); } catch (Exception ignored) { }
                    a.api.exec("PATCH", "/api/me/profile", p, null, new Api.Done() {
                        public void ok(JSONObject b) { a.enterApp(); }
                        public void fail(String m, int s) { a.enterApp(); }
                    });
                    return;
                }
                a.enterApp();
            }

            public void fail(String message, int status) {
                submit.setEnabled(true);
                submit.setText(signUp ? "Create account" : "Log in");
                error.setText(message);
            }
        };

        if (signUp) a.api.signup(email, password, done);
        else a.api.login(email, password, rememberBox.isChecked(), done);
    }

    private void sendRecovery() {
        final String email = emailField.getText().toString().trim();
        error.setText("");
        if (email.length() == 0 || email.indexOf('@') < 1) {
            error.setText("Enter your email address above first.");
            return;
        }
        a.api.recoverPassword(email, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Password reset link sent to " + email + ".");
            }

            public void fail(String message, int status) {
                error.setText(message);
            }
        });
    }

    private void resendConfirmation() {
        final String email = emailField.getText().toString().trim();
        error.setText("");
        if (email.length() == 0 || email.indexOf('@') < 1) {
            error.setText("Enter your email address above first.");
            return;
        }
        a.api.resendVerification(email, new Api.Done() {
            public void ok(JSONObject body) {
                a.toast("Confirmation email re-sent to " + email + ".");
            }

            public void fail(String message, int status) {
                error.setText(message);
            }
        });
    }

    private void openGuestDialog() {
        final MainActivity a = this.a;
        LinearLayout box = Ui.col(a);
        int pad = Ui.dp(a, 16);
        box.setPadding(pad, pad, pad, pad);

        final EditText spaceInput = Ui.input(a, "Enter Space ID (e.g. class-crew)");
        final EditText nameInput = Ui.input(a, "Choose Display Name");
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = Ui.dp(a, 10);
        box.addView(spaceInput);
        box.addView(nameInput, lp);

        new android.app.AlertDialog.Builder(a)
                .setTitle("Continue as Guest")
                .setView(box)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Join Space", new android.content.DialogInterface.OnClickListener() {
                    public void onClick(android.content.DialogInterface d, int which) {
                        final String spaceId = spaceInput.getText().toString().trim();
                        final String displayName = nameInput.getText().toString().trim();
                        if (spaceId.length() == 0 || displayName.length() == 0) {
                            a.toast("Enter both Space ID and Display Name.");
                            return;
                        }
                        new Thread(new Runnable() {
                            public void run() {
                                try {
                                    final JSONObject res = a.api.guestJoin(spaceId, displayName);
                                    final String token = res.optString("token", "");
                                    final JSONObject sp = res.optJSONObject("space");
                                    final String spSlug = sp != null ? sp.optString("id", spaceId) : spaceId;
                                    final String spName = sp != null ? sp.optString("name", spSlug) : spSlug;
                                    a.runOnUiThread(new Runnable() {
                                        public void run() {
                                            a.session.setGuestSession(token, spSlug, spName, displayName);
                                            a.onGuestSignedIn();
                                        }
                                    });
                                } catch (final Exception e) {
                                    a.runOnUiThread(new Runnable() {
                                        public void run() {
                                            a.toast(e.getMessage() != null ? e.getMessage() : "Could not join as guest.");
                                        }
                                    });
                                }
                            }
                        }).start();
                    }
                })
                .show();
    }
}
