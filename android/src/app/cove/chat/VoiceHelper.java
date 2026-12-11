package app.cove.chat;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.content.pm.PackageManager;
import android.media.MediaPlayer;
import android.media.MediaRecorder;
import android.media.PlaybackParams;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;

/** Native voice message recorder (MediaRecorder AAC/MP4) and player (MediaPlayer + speed/seek). */
final class VoiceHelper {
    static final int MAX_DURATION_MS = 5 * 60 * 1000;
    static final int MAX_BYTES = 10 * 1024 * 1024;
    static final int REQ_RECORD_AUDIO = 9102;

    interface OnRecorded {
        void onSend(byte[] bytes, String fileName, String mime, long durationMs);
    }

    static void openRecorder(final MainActivity activity, final OnRecorded callback) {
        if (Build.VERSION.SDK_INT >= 23
                && activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO);
            activity.toast("Grant microphone permission, then tap Voice again.");
            return;
        }

        final File outFile = new File(activity.getCacheDir(), "voice_" + System.currentTimeMillis() + ".m4a");
        final Handler h = new Handler(Looper.getMainLooper());
        final long[] startedAt = {0L};
        final long[] durationMs = {0L};
        final boolean[] recording = {false};
        final MediaRecorder[] rec = {null};
        final MediaPlayer[] previewPlayer = {null};

        LinearLayout box = Ui.col(activity);
        int pad = Ui.dp(activity, 16);
        box.setPadding(pad, pad, pad, pad);

        final TextView status = Ui.text(activity, "Tap Start to record (max 5:00)", 14f, Ui.TEXT);
        box.addView(status);

        LinearLayout controls = Ui.row(activity);
        controls.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        cp.topMargin = Ui.dp(activity, 12);
        box.addView(controls, cp);

        final TextView recBtn = Ui.button(activity, "Start", Ui.ACCENT, Ui.ON_ACCENT);
        final TextView prevBtn = Ui.button(activity, "Preview", Ui.FIELD, Ui.TEXT);
        prevBtn.setEnabled(false);
        controls.addView(recBtn);
        LinearLayout.LayoutParams pp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        pp.leftMargin = Ui.dp(activity, 8);
        controls.addView(prevBtn, pp);

        final Runnable tick = new Runnable() {
            public void run() {
                if (!recording[0]) return;
                long elapsed = System.currentTimeMillis() - startedAt[0];
                if (elapsed >= MAX_DURATION_MS) {
                    recBtn.performClick();
                    return;
                }
                long sec = elapsed / 1000;
                status.setText(String.format("Recording… %d:%02d / 5:00", sec / 60, sec % 60));
                h.postDelayed(this, 500);
            }
        };

        recBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (!recording[0]) {
                    try {
                        MediaRecorder mr = new MediaRecorder();
                        mr.setAudioSource(MediaRecorder.AudioSource.MIC);
                        mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                        mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                        mr.setAudioSamplingRate(44100);
                        mr.setAudioEncodingBitRate(64000);
                        mr.setMaxDuration(MAX_DURATION_MS);
                        mr.setMaxFileSize(MAX_BYTES);
                        mr.setOutputFile(outFile.getAbsolutePath());
                        mr.prepare();
                        mr.start();
                        rec[0] = mr;
                        recording[0] = true;
                        startedAt[0] = System.currentTimeMillis();
                        recBtn.setText("Stop");
                        prevBtn.setEnabled(false);
                        h.post(tick);
                    } catch (Exception e) {
                        activity.toast("Could not start recording: " + e.getMessage());
                    }
                } else {
                    recording[0] = false;
                    h.removeCallbacks(tick);
                    durationMs[0] = Math.max(500L, System.currentTimeMillis() - startedAt[0]);
                    try {
                        if (rec[0] != null) {
                            rec[0].stop();
                            rec[0].release();
                            rec[0] = null;
                        }
                    } catch (Exception ignored) {}
                    long sec = durationMs[0] / 1000;
                    status.setText(String.format("Recorded %d:%02d — ready to preview or send", sec / 60, sec % 60));
                    recBtn.setText("Re-record");
                    prevBtn.setEnabled(true);
                }
            }
        });

        prevBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (!outFile.exists()) return;
                try {
                    if (previewPlayer[0] != null && previewPlayer[0].isPlaying()) {
                        previewPlayer[0].pause();
                        prevBtn.setText("Preview");
                        return;
                    }
                    if (previewPlayer[0] == null) {
                        previewPlayer[0] = new MediaPlayer();
                        previewPlayer[0].setDataSource(outFile.getAbsolutePath());
                        previewPlayer[0].prepare();
                        previewPlayer[0].setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                            public void onCompletion(MediaPlayer mp) {
                                prevBtn.setText("Preview");
                            }
                        });
                    }
                    previewPlayer[0].start();
                    prevBtn.setText("Pause");
                } catch (Exception e) {
                    activity.toast("Preview failed.");
                }
            }
        });

        new AlertDialog.Builder(activity)
                .setTitle("Voice Message")
                .setView(box)
                .setNegativeButton("Discard", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        cleanup(rec[0], previewPlayer[0], outFile, h, tick);
                    }
                })
                .setPositiveButton("Send", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        if (recording[0]) recBtn.performClick();
                        if (!outFile.exists() || outFile.length() == 0) {
                            activity.toast("Record a voice message first.");
                            cleanup(rec[0], previewPlayer[0], outFile, h, tick);
                            return;
                        }
                        if (outFile.length() > MAX_BYTES) {
                            activity.toast("Voice message exceeds 10 MB limit.");
                            cleanup(rec[0], previewPlayer[0], outFile, h, tick);
                            return;
                        }
                        byte[] data = readBytes(outFile);
                        cleanup(rec[0], previewPlayer[0], outFile, h, tick);
                        if (data != null) {
                            callback.onSend(data, outFile.getName(), "audio/mp4", durationMs[0]);
                        }
                    }
                })
                .setOnCancelListener(new DialogInterface.OnCancelListener() {
                    public void onCancel(DialogInterface d) {
                        cleanup(rec[0], previewPlayer[0], outFile, h, tick);
                    }
                })
                .show();
    }

    private static void cleanup(MediaRecorder mr, MediaPlayer mp, File f, Handler h, Runnable tick) {
        h.removeCallbacks(tick);
        try { if (mr != null) mr.release(); } catch (Exception ignored) {}
        try { if (mp != null) mp.release(); } catch (Exception ignored) {}
        try { if (f != null && f.exists()) f.delete(); } catch (Exception ignored) {}
    }

    private static byte[] readBytes(File f) {
        try (FileInputStream in = new FileInputStream(f);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    static View buildAudioPlayerView(final Context ctx, final String url, final long durationMs) {
        LinearLayout row = Ui.row(ctx);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(Ui.dp(ctx, 8), Ui.dp(ctx, 6), Ui.dp(ctx, 8), Ui.dp(ctx, 6));

        final TextView playBtn = Ui.button(ctx, "▶", Ui.ACCENT, Ui.ON_ACCENT);
        final SeekBar seek = new SeekBar(ctx);
        final TextView dur = Ui.text(ctx, formatMs(durationMs), 11.5f, Ui.MUTED);
        final TextView speedBtn = Ui.button(ctx, "1x", Ui.FIELD, Ui.TEXT);

        final MediaPlayer[] player = {null};
        final float[] speeds = {1.0f, 1.5f, 2.0f};
        final int[] speedIdx = {0};
        final Handler h = new Handler(Looper.getMainLooper());

        final Runnable progressTick = new Runnable() {
            public void run() {
                if (player[0] != null && player[0].isPlaying()) {
                    int pos = player[0].getCurrentPosition();
                    seek.setProgress(pos);
                    dur.setText(formatMs(pos));
                    h.postDelayed(this, 250);
                }
            }
        };

        playBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                try {
                    if (player[0] != null && player[0].isPlaying()) {
                        player[0].pause();
                        playBtn.setText("▶");
                        return;
                    }
                    if (player[0] == null) {
                        player[0] = new MediaPlayer();
                        player[0].setDataSource(url);
                        player[0].prepareAsync();
                        playBtn.setText("…");
                        player[0].setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                            public void onPrepared(MediaPlayer mp) {
                                seek.setMax(mp.getDuration());
                                mp.start();
                                playBtn.setText("⏸");
                                h.post(progressTick);
                            }
                        });
                        player[0].setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                            public void onCompletion(MediaPlayer mp) {
                                playBtn.setText("▶");
                                seek.setProgress(0);
                            }
                        });
                    } else {
                        player[0].start();
                        playBtn.setText("⏸");
                        h.post(progressTick);
                    }
                } catch (Exception ignored) {
                    playBtn.setText("▶");
                }
            }
        });

        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar s, int p, boolean fromUser) {
                if (fromUser && player[0] != null) player[0].seekTo(p);
            }
            public void onStartTrackingTouch(SeekBar s) {}
            public void onStopTrackingTouch(SeekBar s) {}
        });

        speedBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                speedIdx[0] = (speedIdx[0] + 1) % speeds.length;
                float sp = speeds[speedIdx[0]];
                speedBtn.setText(sp == 1.0f ? "1x" : (sp == 1.5f ? "1.5x" : "2x"));
                if (Build.VERSION.SDK_INT >= 23 && player[0] != null) {
                    try {
                        PlaybackParams params = player[0].getPlaybackParams();
                        params.setSpeed(sp);
                        player[0].setPlaybackParams(params);
                    } catch (Exception ignored) {}
                }
            }
        });

        row.addView(playBtn);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        sp.leftMargin = Ui.dp(ctx, 6);
        sp.rightMargin = Ui.dp(ctx, 6);
        row.addView(seek, sp);
        row.addView(dur);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        bp.leftMargin = Ui.dp(ctx, 6);
        row.addView(speedBtn, bp);
        return row;
    }

    private static String formatMs(long ms) {
        long s = Math.max(0, ms / 1000);
        return String.format("%d:%02d", s / 60, s % 60);
    }
}
