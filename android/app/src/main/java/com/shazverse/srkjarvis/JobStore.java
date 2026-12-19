package com.shazverse.srkjarvis;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/** Saved jobs (sent by the app) and finished results (waiting for the app to pick up). */
final class JobStore {
    private static final String PREFS = "srk_jobs";
    private JobStore() { }

    private static SharedPreferences p(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static synchronized JSONObject payload(Context c) {
        try { return new JSONObject(p(c).getString("payload", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static synchronized void savePayload(Context c, JSONObject o) { p(c).edit().putString("payload", o.toString()).apply(); }

    /** New jobs from the app. Keeps the newest run info, since a background run may not be picked up yet. */
    static synchronized void setJobs(Context c, String json) {
        try {
            JSONObject next = new JSONObject(json);
            JSONArray oldJobs = payload(c).optJSONArray("jobs");
            JSONArray jobs = next.optJSONArray("jobs");
            if (oldJobs != null && jobs != null) {
                for (int i = 0; i < jobs.length(); i++) {
                    JSONObject j = jobs.getJSONObject(i);
                    for (int k = 0; k < oldJobs.length(); k++) {
                        JSONObject o = oldJobs.getJSONObject(k);
                        if (!o.optString("id").equals(j.optString("id"))) continue;
                        if (o.optLong("lastRun") > j.optLong("lastRun")) {
                            j.put("lastRun", o.optLong("lastRun"));
                            if (o.optString("lastSummary").length() > 0) j.put("lastSummary", o.optString("lastSummary"));
                        }
                        if (o.has("lastTry")) j.put("lastTry", o.optLong("lastTry"));
                    }
                }
            }
            savePayload(c, next);
        } catch (Exception ignored) { }
    }

    static synchronized void addResult(Context c, JSONObject r) {
        try {
            JSONArray a = new JSONArray(p(c).getString("results", "[]"));
            a.put(r);
            JSONArray keep = new JSONArray();
            for (int i = Math.max(0, a.length() - 60); i < a.length(); i++) keep.put(a.get(i));
            p(c).edit().putString("results", keep.toString()).apply();
        } catch (Exception ignored) { }
    }

    static synchronized String takeResults(Context c) {
        String s = p(c).getString("results", "[]");
        p(c).edit().putString("results", "[]").apply();
        return s;
    }

    static boolean anyEnabled(Context c) {
        JSONArray jobs = payload(c).optJSONArray("jobs");
        if (jobs == null) return false;
        for (int i = 0; i < jobs.length(); i++) if (jobs.optJSONObject(i) != null && jobs.optJSONObject(i).optBoolean("enabled")) return true;
        return false;
    }

    /** Same rule as isDue() in www/js/agents.js. */
    static boolean isDue(JSONObject job, long now) {
        if (job == null || !job.optBoolean("enabled")) return false;
        JSONObject sc = job.optJSONObject("schedule");
        if (sc == null) return false;
        long since = job.optLong("lastRun", 0);
        if (since == 0) since = job.optLong("created", 0);
        if ("every".equals(sc.optString("type"))) {
            long h = Math.max(1, sc.optLong("hours", 24));
            return now - since >= h * 3600_000L;
        }
        if ("daily".equals(sc.optString("type"))) {
            String[] t = sc.optString("time", "07:00").split(":");
            Calendar cal = Calendar.getInstance();
            cal.setTimeInMillis(now);
            try {
                cal.set(Calendar.HOUR_OF_DAY, Integer.parseInt(t[0]));
                cal.set(Calendar.MINUTE, t.length > 1 ? Integer.parseInt(t[1]) : 0);
            } catch (NumberFormatException e) { return false; }
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            long target = cal.getTimeInMillis();
            return now >= target && since < target;
        }
        return false;
    }
}
