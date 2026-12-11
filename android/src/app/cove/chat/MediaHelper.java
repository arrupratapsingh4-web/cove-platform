package app.cove.chat;

import android.app.Dialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.MediaController;
import android.widget.TextView;
import android.widget.VideoView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/**
 * Renders chat attachments (images, GIFs, videos, audio, files) and handles
 * authenticated Downloads / inline video playback for both Spaces and DMs.
 */
final class MediaHelper {

    private MediaHelper() { }

    static View renderMediaBlock(final MainActivity a, JSONArray media, boolean mine) {
        LinearLayout wrap = Ui.col(a);
        if (media == null || media.length() == 0) return wrap;

        int maxImgWidth = Ui.dp(a, 236);
        int maxImgHeight = Ui.dp(a, 220);

        for (int i = 0; i < media.length(); i += 1) {
            final JSONObject item = media.optJSONObject(i);
            if (item == null) continue;
            final String kind = item.optString("kind", "file");
            String rawUrl = item.optString("url", "");
            if (rawUrl.length() == 0 && item.has("key")) {
                rawUrl = "/api/files/" + item.optString("key", "");
            }
            if (rawUrl.length() == 0) continue;

            final String absUrl = Ui.absolute(a.session, rawUrl);
            final String href = Ui.mediaHref(a.session, rawUrl);
            final String name = item.optString("name", "image".equals(kind) ? "Image" : "gif".equals(kind) ? "GIF" : "File");
            final String mime = item.optString("type", "");
            long size = item.optLong("size", 0);

            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            if (i > 0) lp.topMargin = Ui.dp(a, 6);

                if ("audio".equals(kind) || item.optString("mime", "").startsWith("audio/") || mime.startsWith("audio/")) {
                wrap.addView(VoiceHelper.buildAudioPlayerView(a, href, item.optLong("durationMs", 0L)), lp);
                continue;
            }
            if ("image".equals(kind) || "gif".equals(kind)) {
                String previewRaw = "gif".equals(kind) ? item.optString("preview", rawUrl) : rawUrl;
                String previewAbs = Ui.absolute(a.session, previewRaw);
                String previewHref = Ui.mediaHref(a.session, previewRaw);

                ImageView img = new ImageView(a);
                img.setAdjustViewBounds(true);
                img.setScaleType(ImageView.ScaleType.FIT_CENTER);
                img.setMaxWidth(maxImgWidth);
                img.setMaxHeight(maxImgHeight);
                img.setMinimumWidth(Ui.dp(a, 120));
                img.setMinimumHeight(Ui.dp(a, 90));
                img.setBackground(Ui.round(Ui.FIELD, Ui.dp(a, 10)));
                img.setClipToOutline(true);
                img.setClickable(true);
                img.setFocusable(true);
                img.setContentDescription(("gif".equals(kind) ? "GIF: " : "Image: ") + name + ". Double tap to open.");
                Ui.loadImage(img, previewAbs, previewHref);
                img.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        Ui.showPicture(a, name, absUrl);
                    }
                });
                wrap.addView(img, lp);
                continue;
            }

            if ("video".equals(kind) || mime.startsWith("video/")) {
                LinearLayout chip = Ui.row(a);
                chip.setMinimumHeight(Ui.dp(a, 48));
                chip.setBackground(Ui.round(mine ? 0x330E1116 : Ui.FIELD, Ui.dp(a, 10)));
                Ui.pad(chip, a, 10, 8, 10, 8);
                chip.setClickable(true);
                chip.setFocusable(true);
                chip.setContentDescription("Play video " + name + (size > 0 ? ", " + sizeLabel(size) : ""));

                TextView icon = Ui.bold(a, "▶", 15f, mine ? 0xFFFFFFFF : Ui.ACCENT);
                icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
                chip.addView(icon);

                LinearLayout meta = Ui.col(a);
                LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(
                        0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
                mp.leftMargin = Ui.dp(a, 8);
                TextView title = Ui.bold(a, name, 13f, mine ? 0xFFFFFFFF : Ui.TEXT);
                meta.addView(title);
                meta.addView(Ui.text(a, size > 0 ? "Video · " + sizeLabel(size) : "Tap to play video",
                        11f, mine ? 0xFFD8D2FF : Ui.MUTED));
                chip.addView(meta, mp);

                chip.setOnClickListener(new View.OnClickListener() {
                    public void onClick(View view) {
                        showVideoDialog(a, name, href, mime);
                    }
                });
                lp.width = Ui.dp(a, 224);
                wrap.addView(chip, lp);
                continue;
            }

            LinearLayout chip = Ui.row(a);
            chip.setMinimumHeight(Ui.dp(a, 48));
            chip.setBackground(Ui.round(mine ? 0x330E1116 : Ui.FIELD, Ui.dp(a, 10)));
            Ui.pad(chip, a, 10, 8, 10, 8);
            chip.setClickable(true);
            chip.setFocusable(true);
            chip.setContentDescription("Download file " + name + (size > 0 ? ", " + sizeLabel(size) : ""));

            TextView icon = Ui.bold(a, mime.startsWith("audio/") ? "♪" : "▤",
                    15f, mine ? 0xFFFFFFFF : Ui.ACCENT);
            icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            chip.addView(icon);

            LinearLayout meta = Ui.col(a);
            LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            mp.leftMargin = Ui.dp(a, 8);
            meta.addView(Ui.bold(a, name, 13f, mine ? 0xFFFFFFFF : Ui.TEXT));
            meta.addView(Ui.text(a, size > 0 ? sizeLabel(size) + " · Tap to save" : "Tap to save",
                    11f, mine ? 0xFFD8D2FF : Ui.MUTED));
            chip.addView(meta, mp);

            chip.setOnClickListener(new View.OnClickListener() {
                public void onClick(View view) {
                    downloadUrl(a, href, name, mime);
                }
            });
            lp.width = Ui.dp(a, 224);
            wrap.addView(chip, lp);
        }
        return wrap;
    }

    static void showVideoDialog(final MainActivity a, final String name, final String url, final String mime) {
        final Dialog dialog = new Dialog(a);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout card = Ui.col(a);
        card.setBackground(Ui.round(Ui.PANEL, Ui.dp(a, 16)));
        Ui.pad(card, a, 14, 14, 14, 14);

        card.addView(Ui.bold(a, name, 14f, Ui.TEXT));

        final VideoView video = new VideoView(a);
        MediaController controller = new MediaController(a);
        controller.setAnchorView(video);
        video.setMediaController(controller);
        video.setVideoURI(Uri.parse(url));
        video.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
            public void onPrepared(MediaPlayer mp) {
                video.start();
            }
        });
        video.setOnErrorListener(new MediaPlayer.OnErrorListener() {
            public boolean onError(MediaPlayer mp, int what, int extra) {
                a.toast("Playing in external viewer or downloading…");
                dialog.dismiss();
                downloadUrl(a, url, name, mime);
                return true;
            }
        });
        LinearLayout.LayoutParams vp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(a, 240));
        vp.topMargin = Ui.dp(a, 10);
        vp.bottomMargin = Ui.dp(a, 10);
        card.addView(video, vp);

        LinearLayout bar = Ui.row(a);
        bar.setGravity(Gravity.END);
        TextView save = Ui.button(a, "Download", Ui.FIELD, Ui.TEXT);
        save.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                downloadUrl(a, url, name, mime);
            }
        });
        bar.addView(save);
        TextView close = Ui.button(a, "Close", Ui.ACCENT, Ui.ON_ACCENT);
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cp.leftMargin = Ui.dp(a, 8);
        close.setOnClickListener(new View.OnClickListener() {
            public void onClick(View view) {
                dialog.dismiss();
            }
        });
        bar.addView(close, cp);
        card.addView(bar);

        dialog.setContentView(card);
        Window w = dialog.getWindow();
        if (w != null) {
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dialog.show();
    }

    static void downloadUrl(MainActivity a, String fullUrl, String filename, String mimeType) {
        if (a == null || fullUrl == null || fullUrl.length() == 0) return;
        String safeName = (filename == null || filename.trim().length() == 0)
                ? "cove-download" : filename.replaceAll("[^A-Za-z0-9._-]", "_");
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(fullUrl));
            if (mimeType != null && mimeType.length() > 0) req.setMimeType(mimeType);
            req.setTitle(safeName);
            req.setDescription("Downloading from Cove");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName);
            DownloadManager dm = (DownloadManager) a.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(req);
                a.toast("Downloading " + safeName + "…");
                return;
            }
        } catch (Exception ignored) { }
        try {
            a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(fullUrl)));
        } catch (ActivityNotFoundException ignored) {
            a.toast("Could not open download link.");
        }
    }

    static String sizeLabel(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return (bytes / 1024) + " KB";
        return String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0));
    }
}
