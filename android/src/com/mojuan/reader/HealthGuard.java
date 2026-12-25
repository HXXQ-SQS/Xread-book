package com.mojuan.reader;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONObject;

/**
 * 健康阅读限制器。
 *
 * 只在前台且打开书籍阅读时计时；所有状态用 SharedPreferences 与时间戳保存，
 * 不使用 Service、AlarmManager、WakeLock、JobScheduler 或后台线程，
 * 应用退到后台即停止计时并移除 Handler 回调，不会在后台耗电。
 */
final class HealthGuard {
    interface Host {
        /** 阅读时长用尽：应立刻退出应用（已写入 banUntil）。 */
        void onReadingLimitReached();
    }

    static final int MIN_READ_MINUTES = 1;
    static final int MAX_READ_MINUTES = 720;     // 12 小时
    static final int MIN_BAN_MINUTES = 1;
    static final int MAX_BAN_MINUTES = 1440;     // 24 小时

    private static final String PREFS = "health_reading";
    private final SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Host host;

    private boolean enabled;
    private int readMinutes;
    private int banMinutes;
    private long accumulatedMs;
    private long banUntilMs;
    private long activeStartElapsed;   // SystemClock.elapsedRealtime()；0 表示未在计时
    private boolean readerOpen;
    private boolean foreground = true;

    private final Runnable deadlineTask = new Runnable() {
        @Override
        public void run() {
            synchronized (HealthGuard.this) {
                checkDeadlineLocked();
            }
        }
    };

    HealthGuard(Context context, Host host) {
        this.prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.host = host;
        this.enabled = prefs.getBoolean("enabled", false);
        this.readMinutes = clampInt(prefs.getInt("read_minutes", 30), MIN_READ_MINUTES, MAX_READ_MINUTES);
        this.banMinutes = clampInt(prefs.getInt("ban_minutes", 10), MIN_BAN_MINUTES, MAX_BAN_MINUTES);
        this.accumulatedMs = Math.max(0L, prefs.getLong("accumulated_ms", 0L));
        this.banUntilMs = Math.max(0L, prefs.getLong("ban_until_ms", 0L));
    }

    private static int clampInt(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    private void persist(boolean sync) {
        SharedPreferences.Editor editor = prefs.edit()
                .putBoolean("enabled", enabled)
                .putInt("read_minutes", readMinutes)
                .putInt("ban_minutes", banMinutes)
                .putLong("accumulated_ms", accumulatedMs)
                .putLong("ban_until_ms", banUntilMs);
        if (sync) editor.commit();
        else editor.apply();
    }

    /** 到点后关闭应用并从此刻开始计算禁止使用时间。 */
    private void enterBanLocked() {
        handler.removeCallbacks(deadlineTask);
        accumulatedMs = 0L;
        activeStartElapsed = 0L;
        readerOpen = false;
        banUntilMs = System.currentTimeMillis() + banMinutes * 60_000L;
        persist(true);
        handler.post(new Runnable() {
            @Override
            public void run() {
                host.onReadingLimitReached();
            }
        });
    }

    private void checkDeadlineLocked() {
        if (!enabled) return;
        long limit = readMinutes * 60_000L;
        long elapsed = accumulatedMs;
        if (activeStartElapsed != 0L) {
            elapsed += Math.max(0L, SystemClock.elapsedRealtime() - activeStartElapsed);
        }
        if (elapsed >= limit) {
            enterBanLocked();
            return;
        }
        if (activeStartElapsed != 0L) {
            long remaining = Math.max(25L, limit - elapsed);
            handler.removeCallbacks(deadlineTask);
            handler.postDelayed(deadlineTask, remaining);
        }
    }

    private void startReadingLocked() {
        if (!enabled || !foreground || !readerOpen) return;
        long now = System.currentTimeMillis();
        if (banUntilMs > now) return;
        if (banUntilMs > 0L) {
            // 禁止期已过，本次阅读从新额度开始
            banUntilMs = 0L;
            accumulatedMs = 0L;
            persist(true);
        }
        if (activeStartElapsed != 0L) {
            checkDeadlineLocked();
            return;
        }
        activeStartElapsed = SystemClock.elapsedRealtime();
        checkDeadlineLocked();
    }

    private void pauseReadingLocked() {
        handler.removeCallbacks(deadlineTask);
        if (activeStartElapsed == 0L) return;
        accumulatedMs += Math.max(0L, SystemClock.elapsedRealtime() - activeStartElapsed);
        activeStartElapsed = 0L;
        persist(false);
        checkDeadlineLocked();
    }

    public synchronized void setReaderOpen(boolean open) {
        readerOpen = open;
        if (open) startReadingLocked();
        else pauseReadingLocked();
    }

    public synchronized void setForeground(boolean isForeground) {
        foreground = isForeground;
        if (!isForeground) {
            pauseReadingLocked();
            handler.removeCallbacks(deadlineTask);
        } else if (readerOpen) {
            startReadingLocked();
        }
    }

    public synchronized boolean configure(boolean enable, int readMin, int banMin) {
        if (enable) {
            if (readMin < MIN_READ_MINUTES || readMin > MAX_READ_MINUTES
                    || banMin < MIN_BAN_MINUTES || banMin > MAX_BAN_MINUTES) {
                return false;
            }
        } else {
            if (readMin < MIN_READ_MINUTES || readMin > MAX_READ_MINUTES) readMin = readMinutes;
            if (banMin < MIN_BAN_MINUTES || banMin > MAX_BAN_MINUTES) banMin = banMinutes;
        }
        boolean wasEnabled = enabled;
        if (!enable) {
            enabled = false;
            readMinutes = readMin;
            banMinutes = banMin;
            accumulatedMs = 0L;
            activeStartElapsed = 0L;
            banUntilMs = 0L;
            handler.removeCallbacks(deadlineTask);
            persist(true);
            return true;
        }
        readMinutes = readMin;
        banMinutes = banMin;
        if (!wasEnabled) {
            accumulatedMs = 0L;
            banUntilMs = 0L;
        }
        enabled = true;
        persist(true);
        if (readerOpen && foreground) startReadingLocked();
        return true;
    }

    public synchronized boolean isBanned() {
        return enabled && banUntilMs > System.currentTimeMillis();
    }

    public synchronized long getBanRemainingMs() {
        long now = System.currentTimeMillis();
        if (!enabled || banUntilMs <= now) return 0L;
        return banUntilMs - now;
    }

    /** 禁止时间已结束时清零状态，供返回正常界面使用。 */
    public synchronized void expireBanIfDone() {
        if (banUntilMs > 0L && System.currentTimeMillis() >= banUntilMs) {
            banUntilMs = 0L;
            accumulatedMs = 0L;
            persist(true);
        }
    }

    public synchronized String stateJson() {
        long now = System.currentTimeMillis();
        boolean banned = enabled && banUntilMs > now;
        long used = accumulatedMs;
        if (activeStartElapsed != 0L) {
            used += Math.max(0L, SystemClock.elapsedRealtime() - activeStartElapsed);
        }
        long limitMs = readMinutes * 60_000L;
        if (used > limitMs) used = limitMs;
        JSONObject json = new JSONObject();
        try {
            json.put("enabled", enabled);
            json.put("readMinutes", readMinutes);
            json.put("banMinutes", banMinutes);
            json.put("usedMs", used);
            json.put("readingRemainingMs", enabled ? Math.max(0L, limitMs - used) : 0L);
            json.put("banned", banned);
            json.put("banRemainingMs", banned ? Math.max(0L, banUntilMs - now) : 0L);
            json.put("reading", activeStartElapsed != 0L);
        } catch (Exception ignored) { /* JSONObject.put 不抛受检异常 */ }
        return json.toString();
    }

    public synchronized void destroy() {
        handler.removeCallbacks(deadlineTask);
        if (activeStartElapsed != 0L) {
            pauseReadingLocked();
            handler.removeCallbacks(deadlineTask);
        }
    }
}
