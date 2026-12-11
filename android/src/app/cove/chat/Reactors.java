package app.cove.chat;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;

/** Lists the people behind one emoji reaction, fetched when opened. */
final class Reactors {

    private Reactors() { }

    static String query(String emoji) {
        try {
            return URLEncoder.encode(emoji, "UTF-8");
        } catch (Exception error) {
            return "";
        }
    }

    static void show(final MainActivity a, final String emoji, JSONObject body) {
        final Dialog dialog = new Dialog(a);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout card = Ui.col(a);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 18)));
        Ui.pad(card, a, 16, 14, 16, 12);

        JSONArray users = body.optJSONArray("users");
        int count = body.optInt("count", users == null ? 0 : users.length());

        LinearLayout head = Ui.row(a);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.addView(Ui.bold(a, emoji + "  " + count, 18f, Ui.TEXT));
        View spacer = new View(a);
        head.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));
        TextView close = Ui.text(a, "✕", 18f, Ui.MUTED);
        close.setGravity(Gravity.CENTER);
        Ui.minTouchTarget(close, a);
        close.setPadding(Ui.dp(a, 8), 0, Ui.dp(a, 2), 0);
        close.setContentDescription("Close reactions list");
        close.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { dialog.dismiss(); }
        });
        head.addView(close);
        card.addView(head);

        TextView sub = Ui.text(a, count == 1 ? "1 person reacted" : count + " people reacted",
                11.5f, Ui.MUTED);
        sub.setPadding(0, Ui.dp(a, 2), 0, Ui.dp(a, 8));
        card.addView(sub);

        LinearLayout list = Ui.col(a);
        if (users == null || users.length() == 0) {
            list.addView(Ui.text(a, "No reactions yet.", 13f, Ui.MUTED));
        }
        for (int i = 0; users != null && i < users.length(); i += 1) {
            JSONObject user = users.optJSONObject(i);
            if (user == null) continue;
            String name = user.optString("displayName", "");
            if (name.length() == 0) name = user.optString("username", "Cove user");
            LinearLayout row = Ui.row(a);
            row.setGravity(Gravity.CENTER_VERTICAL);
            Ui.pad(row, a, 0, 5, 0, 5);
            row.addView(Ui.avatarView(a, a.session, name, user.optString("avatarUrl", ""), 32));
            LinearLayout who = Ui.col(a);
            LinearLayout.LayoutParams whoParams = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            whoParams.leftMargin = Ui.dp(a, 10);
            who.addView(Ui.bold(a, Ui.cleanName(name, "Cove user"), 13.5f, Ui.TEXT));
            String handle = user.optString("username", "");
            if (handle.length() > 0) who.addView(Ui.text(a, "@" + handle, 11f, Ui.MUTED));
            row.addView(who, whoParams);
            list.addView(row);
        }

        ScrollView scroll = new ScrollView(a);
        scroll.addView(list, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        card.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 240)));

        TextView done = Ui.text(a, "Close", 13f, Ui.ACCENT);
        done.setGravity(Gravity.CENTER);
        done.setMinimumHeight(Ui.dp(a, 48));
        done.setClickable(true);
        done.setFocusable(true);
        done.setPadding(0, Ui.dp(a, 10), 0, Ui.dp(a, 2));
        done.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) { dialog.dismiss(); }
        });
        card.addView(done);

        dialog.setContentView(card);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dialog.show();
    }
}
