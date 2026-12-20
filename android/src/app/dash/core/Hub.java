package app.dash.core;

import java.net.HttpURLConnection;
import java.net.URL;

/** Shared app state: what the phone is playing, where the car is, and phone remote control. */
public final class Hub {
    public static final Hub I = new Hub();
    private Hub() {}

    // now playing (from AirPlay)
    public volatile String title, artist, album, device, phoneIp, dacpId, activeRemote;
    public volatile boolean connected, playing;
    public volatile double pos, dur; public volatile long posAt;
    public volatile byte[] art; public volatile String artMime = "image/jpeg"; public volatile int artVer;
    public volatile String dacpHost; public volatile int dacpPort;
    // location
    public volatile double lat, lon, speed = -1, acc = -1, heading = -1;
    public volatile long locAt; public volatile String locSrc = "";
    public volatile long phoneLocAt;
    // info
    public volatile String ip = "", airName = "Dash", ssid = "";
    public volatile int airState; // 0 starting, 1 ready, -1 failed
    private final java.util.LinkedList<String> events = new java.util.LinkedList<String>();

    public void log(String msg) {
        String t = new java.text.SimpleDateFormat("h:mm:ss", java.util.Locale.US).format(new java.util.Date());
        synchronized (events) { events.addFirst(t + "  " + msg); while (events.size() > 40) events.removeLast(); }
    }
    private String eventsJson() {
        StringBuilder b = new StringBuilder("[");
        synchronized (events) { for (String e : events) { if (b.length() > 1) b.append(','); b.append(q(e)); } }
        return b.append(']').toString();
    }

    public synchronized void setLocation(double la, double lo, double spd, double ac, double hd, String src) {
        long now = System.currentTimeMillis();
        boolean phone = "phone".equals(src);
        if (!phone && now - phoneLocAt < 30000) return; // phone fixes win while they keep coming
        if (spd < 0 && locAt > 0 && src.equals(locSrc)) { // work out speed and heading from the last fix
            double dt = (now - locAt) / 1000.0;
            if (dt >= 0.5 && dt <= 30) {
                double m = dist(lat, lon, la, lo);
                spd = m / dt;
                if (m > 5) hd = bearing(lat, lon, la, lo);
            }
        }
        lat = la; lon = lo; speed = spd; acc = ac; locAt = now; locSrc = src;
        if (hd >= 0) heading = hd;
        if (phone) { if (now - phoneLocAt > 60000) log("Location arriving from the phone"); phoneLocAt = now; }
    }

    static double dist(double a1, double o1, double a2, double o2) {
        double r = Math.PI / 180, dLa = (a2 - a1) * r, dLo = (o2 - o1) * r;
        double h = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
        return 2 * 6371000 * Math.asin(Math.sqrt(h));
    }
    static double bearing(double a1, double o1, double a2, double o2) {
        double r = Math.PI / 180, y = Math.sin((o2 - o1) * r) * Math.cos(a2 * r);
        double x = Math.cos(a1 * r) * Math.sin(a2 * r) - Math.sin(a1 * r) * Math.cos(a2 * r) * Math.cos((o2 - o1) * r);
        return (Math.atan2(y, x) / r + 360) % 360;
    }

    private static String q(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    public String json() {
        long now = System.currentTimeMillis();
        double p = pos + (playing && posAt > 0 ? (now - posAt) / 1000.0 : 0);
        if (dur > 0 && p > dur) p = dur;
        return "{\"connected\":" + connected + ",\"playing\":" + playing + ",\"title\":" + q(title) + ",\"artist\":" + q(artist)
                + ",\"album\":" + q(album) + ",\"device\":" + q(device) + ",\"pos\":" + p + ",\"dur\":" + dur
                + ",\"artVer\":" + (art != null ? artVer : 0) + ",\"canControl\":" + (dacpPort > 0)
                + ",\"lat\":" + lat + ",\"lon\":" + lon + ",\"speed\":" + speed + ",\"acc\":" + acc + ",\"heading\":" + heading
                + ",\"locAge\":" + (locAt > 0 ? (now - locAt) : -1) + ",\"locSrc\":" + q(locSrc)
                + ",\"ip\":" + q(ip) + ",\"airName\":" + q(airName) + ",\"ssid\":" + q(ssid) + ",\"airState\":" + airState
                + ",\"hotspot\":" + (ip != null && ip.startsWith("172.20.10.")) + ",\"events\":" + eventsJson() + "}";
    }

    /** Jumps to a position in the song (milliseconds). */
    public void seek(long ms) {
        control("setproperty?dacp.playingtime=" + ms);
        pos = ms / 1000.0; posAt = System.currentTimeMillis();
    }

    /** Sends a remote-control command to the phone (DACP). cmd: playpause, nextitem, previtem, volumeup, volumedown */
    public void control(final String cmd) {
        final String host = dacpHost != null ? dacpHost : phoneIp;
        final int port = dacpPort; final String ar = activeRemote;
        if (host == null || port <= 0 || ar == null) return;
        new Thread(new Runnable() { public void run() {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL("http://" + (host.contains(":") ? "[" + host + "]" : host) + ":" + port + "/ctrl-int/1/" + cmd).openConnection();
                c.setRequestProperty("Active-Remote", ar);
                c.setConnectTimeout(2000); c.setReadTimeout(2000);
                c.getResponseCode(); c.disconnect();
            } catch (Exception e) {}
        } }).start();
    }
}
