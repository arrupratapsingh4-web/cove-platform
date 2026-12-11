package app.cove.chat;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** Shared Cove bottom-sheet menu used by every Android action menu. */
final class Menus {

    static final class Item {
        final String icon;
        final String label;
        final boolean danger;
        final boolean enabled;
        final Runnable action;

        private Item(String icon, String label, boolean danger, boolean enabled, Runnable action) {
            this.icon = icon;
            this.label = label;
            this.danger = danger;
            this.enabled = enabled;
            this.action = action;
        }
    }

    static Item item(String icon, String label, Runnable action) {
        return new Item(icon, label, false, true, action);
    }

    static Item danger(String icon, String label, Runnable action) {
        return new Item(icon, label, true, true, action);
    }

    static Item disabled(String icon, String label) {
        return new Item(icon, label, false, false, null);
    }

    /** Callback shared by the quick-reaction strip and the full emoji picker. */
    interface ReactionPick {
        void onPick(String emoji);
    }

    private Menus() { }

    static void show(final MainActivity activity, String title, String subtitle, Item... items) {
        show(activity, title, subtitle, null, null, null, null, items);
    }

    /**
     * Message menus pass a quick-reaction row plus a "+" button that opens the
     * full palette. Choosing an emoji dismisses the sheet first, then runs the
     * same reaction handler the chips use, so counts stay consistent.
     */
    static void show(final MainActivity activity, String title, String subtitle,
                     java.util.List<String> quickEmojis, java.util.Set<String> mineEmojis,
                     final ReactionPick onReact, final Runnable onMore, Item... items) {
        if (activity == null || activity.isFinishing()) return;

        final Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout card = Ui.col(activity);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(activity, 20)));
        Ui.pad(card, activity, 8, 14, 8, 10);

        LinearLayout header = Ui.col(activity);
        Ui.pad(header, activity, 14, 4, 14, 8);
        if (title != null && title.length() > 0) {
            header.addView(Ui.bold(activity, title, 17f, Ui.TEXT));
        }
        if (subtitle != null && subtitle.length() > 0) {
            TextView sub = Ui.text(activity, subtitle, 12f, Ui.MUTED);
            sub.setPadding(0, Ui.dp(activity, 3), 0, 0);
            header.addView(sub);
        }
        card.addView(header);

        if (quickEmojis != null && !quickEmojis.isEmpty()) {
            HorizontalScrollView stripScroll = new HorizontalScrollView(activity);
            stripScroll.setHorizontalScrollBarEnabled(false);
            LinearLayout strip = Ui.row(activity);
            strip.setPadding(0, Ui.dp(activity, 2), 0, Ui.dp(activity, 8));
            stripScroll.addView(strip, new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            int cell = Ui.dp(activity, 48);
            for (final String emoji : quickEmojis) {
                boolean active = mineEmojis != null && mineEmojis.contains(emoji);
                TextView chip = Ui.text(activity, emoji, 19f, Ui.TEXT);
                chip.setGravity(Gravity.CENTER);
                chip.setBackground(Ui.round(active ? 0x2E8B7CFF : Ui.FIELD, Ui.dp(activity, 10)));
                chip.setClickable(true);
                chip.setContentDescription(active ? "Remove " + emoji : "React with " + emoji);
                chip.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        dialog.dismiss();
                        if (onReact != null) onReact.onPick(emoji);
                    }
                });
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(cell, cell);
                params.rightMargin = Ui.dp(activity, 5);
                strip.addView(chip, params);
            }

            TextView more = Ui.text(activity, "+", 21f, Ui.ACCENT);
            more.setGravity(Gravity.CENTER);
            more.setBackground(Ui.round(Ui.FIELD, Ui.dp(activity, 10)));
            more.setClickable(true);
            more.setContentDescription("More reactions");
            more.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    dialog.dismiss();
                    if (onMore != null) onMore.run();
                }
            });
            strip.addView(more, new LinearLayout.LayoutParams(cell, cell));

            card.addView(stripScroll);

            View stripLine = new View(activity);
            stripLine.setBackgroundColor(Ui.DIVIDER);
            card.addView(stripLine, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, 1));
        }

        boolean first = true;
        for (final Item item : items) {
            if (item == null) continue;
            if (!first) {
                View line = new View(activity);
                line.setBackgroundColor(Ui.DIVIDER);
                LinearLayout.LayoutParams lineParams = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, 1);
                lineParams.leftMargin = Ui.dp(activity, 14);
                lineParams.rightMargin = Ui.dp(activity, 14);
                card.addView(line, lineParams);
            }
            first = false;

            LinearLayout row = Ui.row(activity);
            row.setBackground(Ui.round(Ui.PANEL, Ui.dp(activity, 12)));
            row.setMinimumHeight(Ui.dp(activity, 52));
            Ui.pad(row, activity, 14, 13, 14, 13);
            row.setClickable(item.enabled);
            row.setFocusable(item.enabled);
            row.setAlpha(item.enabled ? 1f : 0.45f);

            TextView icon = Ui.text(activity, item.icon == null ? "" : item.icon, 17f,
                    item.danger ? Ui.DANGER : Ui.ACCENT);
            icon.setGravity(Gravity.CENTER);
            icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            icon.setLayoutParams(new LinearLayout.LayoutParams(Ui.dp(activity, 28),
                    ViewGroup.LayoutParams.WRAP_CONTENT));
            row.addView(icon);

            TextView label = Ui.text(activity, item.label, 15f,
                    item.danger ? Ui.DANGER : Ui.TEXT);
            label.setPadding(Ui.dp(activity, 8), 0, 0, 0);
            row.addView(label, new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            if (item.enabled) {
                row.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        dialog.dismiss();
                        if (item.action != null) item.action.run();
                    }
                });
            }
            card.addView(row);
        }

        View gap = new View(activity);
        card.addView(gap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(activity, 6)));

        TextView cancel = Ui.text(activity, "Cancel", 14f, Ui.MUTED);
        cancel.setGravity(Gravity.CENTER);
        cancel.setMinHeight(Ui.dp(activity, 48));
        cancel.setBackground(Ui.round(Ui.FIELD, Ui.dp(activity, 12)));
        cancel.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                dialog.dismiss();
            }
        });
        card.addView(cancel, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(false);
        scroll.addView(card, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        dialog.setContentView(scroll);
        dialog.setCanceledOnTouchOutside(true);
        dialog.setCancelable(true);

        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.dimAmount = 0.55f;
            window.setAttributes(attrs);
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            window.setGravity(Gravity.BOTTOM);
        }
        dialog.show();

        Window shown = dialog.getWindow();
        if (shown != null) {
            shown.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT);
            shown.setGravity(Gravity.BOTTOM);
        }
    }
}
