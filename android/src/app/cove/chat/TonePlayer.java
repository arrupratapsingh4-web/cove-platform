package app.cove.chat;

import android.content.Context;
import android.media.AudioManager;
import android.media.ToneGenerator;

/** Subtle audio feedback honoring the account's global and per-channel sound prefs. */
final class TonePlayer {

    private static long lastPlayedAt = 0;

    private TonePlayer() { }

    static void play(Context context, Session session, boolean channelSoundEnabled) {
        if (context == null || session == null) return;
        if (!session.sound || !channelSoundEnabled) return;
        long now = System.currentTimeMillis();
        if (now - lastPlayedAt < 1200) return;
        lastPlayedAt = now;
        try {
            final ToneGenerator tg = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, 45);
            tg.startTone(ToneGenerator.TONE_PROP_BEEP, 70);
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(new Runnable() {
                public void run() {
                    try { tg.release(); } catch (Exception ignored) { }
                }
            }, 150);
        } catch (Exception ignored) {
            /* muted or unsupported audio hardware */
        }
    }
}
