package com.shazverse.srkjarvis;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runs the morning digest and monitors while the app is closed (about every 15 minutes,
 * as Android allows). Calls Gemini with Google Search directly, saves the result for the
 * app and shows a notification. Mirrors runSpec() in www/js/agents.js.
 */
public class JobWorker extends Worker {
    private static final String CHANNEL = "srk_jarvis_jobs";
    private static final String WORK = "srk-jarvis-jobs";

    public JobWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static void schedule(Context c) {
        WorkManager wm = WorkManager.getInstance(c);
        if (!JobStore.anyEnabled(c)) { wm.cancelUniqueWork(WORK); return; }
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(JobWorker.class, 15, TimeUnit.MINUTES)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build();
        wm.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        JSONObject p = JobStore.payload(c);
        String key = p.optString("apiKey");
        String model = p.optString("model", "gemini-2.5-flash");
        JSONArray jobs = p.optJSONArray("jobs");
        if (key.isEmpty() || jobs == null) return Result.success();
        long now = System.currentTimeMillis();
        boolean changed = false;
        for (int i = 0; i < jobs.length(); i++) {
            JSONObject spec = jobs.optJSONObject(i);
            if (!JobStore.isDue(spec, now)) continue;
            if (now - spec.optLong("lastTry", 0) < 30 * 60_000L) continue; // failed recently
            try { spec.put("lastTry", now); } catch (Exception ignored) { }
            changed = true;
            try {
                JSONObject r = run(spec, key, model);
                spec.put("lastRun", r.getLong("at"));
                if ("monitor".equals(spec.optString("kind"))) spec.put("lastSummary", r.optString("text"));
                JobStore.addResult(c, r);
                if ("digest".equals(r.optString("kind"))) notify(c, "☀️ Your morning digest is ready", r.optString("text"), "digest");
                else if (r.optBoolean("changed")) notify(c, "📡 " + r.optString("title"), r.optString("text"), "monitor");
            } catch (Exception e) {
                try { spec.put("lastError", String.valueOf(e.getMessage())); } catch (Exception ignored) { }
            }
        }
        if (changed) {
            // re-read so a setJobs() from the app during the run isn't lost
            JSONObject fresh = JobStore.payload(c);
            JSONArray fj = fresh.optJSONArray("jobs");
            if (fj != null) {
                for (int i = 0; i < fj.length(); i++) {
                    JSONObject f = fj.optJSONObject(i);
                    for (int k = 0; k < jobs.length(); k++) {
                        JSONObject d = jobs.optJSONObject(k);
                        if (f == null || d == null || !f.optString("id").equals(d.optString("id"))) continue;
                        try {
                            if (d.optLong("lastRun") > f.optLong("lastRun")) { f.put("lastRun", d.optLong("lastRun")); f.put("lastSummary", d.optString("lastSummary")); }
                            f.put("lastTry", d.optLong("lastTry"));
                        } catch (Exception ignored) { }
                    }
                }
                JobStore.savePayload(c, fresh);
            }
        }
        return Result.success();
    }

    private static String fill(String text, JSONObject spec) {
        String date = new SimpleDateFormat("EEEE, d MMMM yyyy", new Locale("en", "IN")).format(new Date());
        String last = spec.optString("lastSummary");
        if (last.isEmpty()) last = "(nothing yet — this is the first check)";
        return text.replace("{{DATE}}", date).replace("{{LAST}}", last);
    }

    private static JSONObject run(JSONObject spec, String key, String model) throws Exception {
        JSONObject body = new JSONObject();
        body.put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", fill(spec.optString("system"), spec)))));
        body.put("contents", new JSONArray().put(new JSONObject().put("role", "user")
                .put("parts", new JSONArray().put(new JSONObject().put("text", fill(spec.optString("user"), spec))))));
        body.put("tools", new JSONArray().put(new JSONObject().put("google_search", new JSONObject())));
        body.put("generationConfig", new JSONObject().put("temperature", 0.5));

        URL url = new URL("https://generativelanguage.googleapis.com/v1beta/models/" + URLEncoder.encode(model, "UTF-8")
                + ":generateContent?key=" + URLEncoder.encode(key, "UTF-8"));
        HttpURLConnection h = (HttpURLConnection) url.openConnection();
        h.setConnectTimeout(20000);
        h.setReadTimeout(120000);
        h.setRequestMethod("POST");
        h.setDoOutput(true);
        h.setRequestProperty("Content-Type", "application/json");
        try (OutputStream os = h.getOutputStream()) { os.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
        int code = h.getResponseCode();
        String resp = read(code >= 400 ? h.getErrorStream() : h.getInputStream());
        h.disconnect();
        if (code >= 400) throw new Exception("Gemini HTTP " + code);

        JSONObject j = new JSONObject(resp);
        JSONObject cand = j.getJSONArray("candidates").getJSONObject(0);
        StringBuilder text = new StringBuilder();
        JSONArray parts = cand.optJSONObject("content") == null ? null : cand.getJSONObject("content").optJSONArray("parts");
        if (parts != null) for (int i = 0; i < parts.length(); i++) {
            JSONObject pt = parts.getJSONObject(i);
            if (pt.has("text") && !pt.optBoolean("thought")) text.append(pt.getString("text"));
        }
        JSONArray sources = new JSONArray();
        JSONObject gm = cand.optJSONObject("groundingMetadata");
        if (gm != null && gm.optJSONArray("groundingChunks") != null) {
            JSONArray ch = gm.getJSONArray("groundingChunks");
            for (int i = 0; i < ch.length(); i++) {
                JSONObject w = ch.getJSONObject(i).optJSONObject("web");
                if (w != null) sources.put(new JSONObject().put("title", w.optString("title", w.optString("uri"))).put("url", w.optString("uri")));
            }
        }

        long at = System.currentTimeMillis();
        JSONObject r = new JSONObject();
        r.put("id", "a" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        r.put("jobId", spec.optString("id"));
        r.put("kind", spec.optString("kind"));
        r.put("at", at);
        r.put("sources", sources);
        String out = text.toString().trim();
        if ("digest".equals(spec.optString("kind"))) {
            r.put("title", "Morning digest — " + new SimpleDateFormat("d MMM", Locale.ENGLISH).format(new Date(at)));
            r.put("text", out);
            r.put("changed", true);
            r.put("unread", true);
        } else {
            Matcher st = Pattern.compile("STATUS:\\s*\\**\\s*(NEW|SAME)", Pattern.CASE_INSENSITIVE).matcher(out);
            boolean isNew = !st.find() || st.group(1).equalsIgnoreCase("NEW");
            Matcher sm = Pattern.compile("SUMMARY:\\s*", Pattern.CASE_INSENSITIVE).matcher(out);
            String summary = sm.find() ? out.substring(sm.end()).trim() : out.replaceAll("(?i)STATUS:\\s*\\**\\s*(NEW|SAME)\\**", "").trim();
            boolean changed = isNew || spec.optString("lastSummary").isEmpty();
            r.put("title", spec.optString("title"));
            r.put("text", summary);
            r.put("changed", changed);
            r.put("unread", changed);
        }
        return r;
    }

    private static String read(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        int n;
        while ((n = in.read(b)) > 0) bo.write(b, 0, n);
        in.close();
        return bo.toString("UTF-8");
    }

    static void notify(Context c, String title, String body, String tab) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Digest and monitor alerts", NotificationManager.IMPORTANCE_DEFAULT));
        }
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (tab != null) open.putExtra("tab", tab);
        PendingIntent pi = PendingIntent.getActivity(c, tab == null ? 0 : tab.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String plain = body == null ? "" : body.replaceAll("[#*_>`]", "").replaceAll("\\s+", " ").trim();
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_srk)
                .setContentTitle(title)
                .setContentText(plain.length() > 120 ? plain.substring(0, 118) + "…" : plain)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(plain.length() > 600 ? plain.substring(0, 598) + "…" : plain))
                .setContentIntent(pi)
                .setAutoCancel(true);
        try { NotificationManagerCompat.from(c).notify((int) (System.currentTimeMillis() % 100000), b.build()); } catch (SecurityException ignored) { }
    }
}
