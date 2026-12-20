package app.dash.core;

import java.io.*;
import java.net.*;
import java.util.*;

/**
 * Tiny HTTP server on the tablet. It serves the dashboard screens to the app's WebView,
 * the state API, album art, and the /loc endpoint the iPhone Shortcut sends its location to.
 */
public final class WebServer {
    public interface Assets { InputStream open(String path) throws IOException; }

    private final Assets assets;
    /** Called after a preference changes so the app can save it. */
    public volatile Runnable prefs;
    private ServerSocket server;
    private volatile boolean running;

    public WebServer(Assets a) { assets = a; }

    public void start(int port) throws IOException {
        server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(port));
        running = true;
        Thread t = new Thread(new Runnable() { public void run() {
            while (running) {
                try {
                    final Socket s = server.accept();
                    Thread h = new Thread(new Runnable() { public void run() { handle(s); } }, "web");
                    h.setDaemon(true); h.start();
                } catch (IOException e) {}
            }
        } }, "web-accept");
        t.setDaemon(true); t.start();
    }

    public void stop() { running = false; try { server.close(); } catch (Exception e) {} }

    private static String line(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder(); int c;
        while ((c = in.read()) != -1) { if (c == '\n') break; if (c != '\r') sb.append((char) c); }
        return c == -1 && sb.length() == 0 ? null : sb.toString();
    }

    static Map<String, String> query(String q) {
        Map<String, String> m = new HashMap<String, String>();
        if (q == null) return m;
        for (String kv : q.split("&")) {
            int i = kv.indexOf('=');
            try {
                if (i > 0) m.put(URLDecoder.decode(kv.substring(0, i), "UTF-8").toLowerCase(Locale.US), URLDecoder.decode(kv.substring(i + 1), "UTF-8").trim());
            } catch (Exception e) {}
        }
        return m;
    }

    /** Reads numbers that may use a comma as the decimal mark (iPhones in some regions do that). */
    static double num(String s, double def) {
        if (s == null || s.isEmpty()) return def;
        try { return Double.parseDouble(s.replace(',', '.').replaceAll("[^0-9.eE+\\-]", "")); } catch (Exception e) { return def; }
    }

    private void handle(Socket s) {
        try {
            s.setSoTimeout(10000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            String req = line(in);
            if (req == null) return;
            String[] parts = req.split(" ");
            String method = parts[0], target = parts.length > 1 ? parts[1] : "/";
            int len = 0; String l; String ctype = "";
            while ((l = line(in)) != null && !l.isEmpty()) {
                String lo = l.toLowerCase(Locale.US);
                if (lo.startsWith("content-length:")) len = Integer.parseInt(l.substring(15).trim());
                if (lo.startsWith("content-type:")) ctype = lo.substring(13).trim();
            }
            byte[] body = new byte[Math.min(len, 65536)];
            int r = 0; while (r < body.length) { int k = in.read(body, r, body.length - r); if (k < 0) break; r += k; }
            int qi = target.indexOf('?');
            String path = qi >= 0 ? target.substring(0, qi) : target;
            Map<String, String> q = query(qi >= 0 ? target.substring(qi + 1) : null);
            String raw = new String(body, "UTF-8");
            if (method.equals("POST") && body.length > 0 && !path.equals("/api/playlists") && !path.equals("/api/tracks")) {
                String b = new String(body, "UTF-8");
                if (ctype.contains("json")) { // flat JSON: {"lat":1.2,"lon":3.4}
                    java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"(\\w+)\"\\s*:\\s*\"?([^\",}]*)").matcher(b);
                    while (m.find()) q.put(m.group(1).toLowerCase(Locale.US), m.group(2).trim());
                } else q.putAll(query(b));
            }
            Hub h = Hub.I;
            if (path.equals("/loc") || path.equals("/api/loc")) {
                double la = num(q.get("lat"), Double.NaN), lo = num(q.containsKey("lon") ? q.get("lon") : q.get("lng"), Double.NaN);
                if (Double.isNaN(la) || Double.isNaN(lo) || (la == 0 && lo == 0)) {
                    h.log("Phone sent a location the app couldn't read: " + (target.length() > 120 ? target.substring(0, 120) : target));
                    send(out, 400, "text/plain", "Missing lat and lon\n".getBytes("UTF-8")); return;
                }
                double spd = num(q.get("speed"), -1);
                if (spd >= 0 && "mph".equals(q.get("unit"))) spd /= 2.23694; else if (spd >= 0 && "kmh".equals(q.get("unit"))) spd /= 3.6;
                h.setLocation(la, lo, spd, num(q.get("acc"), -1), num(q.get("heading"), -1), "phone");
                send(out, 200, "text/plain; charset=utf-8", h.takePending().getBytes("UTF-8"));
            } else if (path.equals("/api/log")) {
                String m = q.containsKey("msg") ? q.get("msg") : new String(body, "UTF-8");
                if (m.length() > 200) m = m.substring(0, 200);
                if (!m.isEmpty()) h.log("Screen: " + m);
                send(out, 200, "text/plain", "OK\n".getBytes("UTF-8"));
            } else if (path.equals("/api/state")) {
                send(out, 200, "application/json", h.json().getBytes("UTF-8"));
            } else if (path.equals("/api/art")) {
                byte[] a = h.art;
                if (a == null) send(out, 404, "text/plain", new byte[0]); else send(out, 200, h.artMime, a);
            } else if (path.equals("/api/next")) { // the Shortcut asks: anything to play?
                send(out, 200, "text/plain; charset=utf-8", h.takePending().getBytes("UTF-8"));
            } else if (path.equals("/api/playlists")) { // the Shortcut sends playlist names, one per line
                String txt = q.containsKey("list") ? q.get("list") : raw;
                if (txt.startsWith("list=")) txt = URLDecoder.decode(txt.substring(5), "UTF-8");
                java.util.List<String> names = Hub.lines(txt);
                synchronized (h.playlists) { h.playlists.clear(); h.playlists.addAll(names); }
                h.playlistsAt = System.currentTimeMillis();
                h.log("Got " + names.size() + " playlists from the iPhone");
                send(out, 200, "text/plain; charset=utf-8", h.takePending().getBytes("UTF-8"));
            } else if (path.equals("/api/tracks")) { // the Shortcut sends a playlist's songs, one per line
                String txt = q.containsKey("list") ? q.get("list") : raw;
                if (txt.startsWith("list=")) txt = URLDecoder.decode(txt.substring(5), "UTF-8");
                java.util.List<String> names = Hub.lines(txt);
                synchronized (h.tracks) { h.tracks.clear(); h.tracks.addAll(names); }
                h.tracksOf = q.containsKey("playlist") ? q.get("playlist") : h.lastAsked;
                h.log("Got " + names.size() + " songs for the queue");
                send(out, 200, "text/plain", "OK".getBytes("UTF-8"));
            } else if (path.equals("/api/play")) { // tapped a playlist on the tablet
                String n = q.get("playlist");
                if (n != null && !n.isEmpty()) h.requestPlaylist(n);
                send(out, 200, "text/plain", "OK\n".getBytes("UTF-8"));
            } else if (path.equals("/api/pref")) {
                if (q.containsKey("boot")) { h.bootStart = "1".equals(q.get("boot")); if (prefs != null) prefs.run(); }
                send(out, 200, "text/plain", "OK\n".getBytes("UTF-8"));
            } else if (path.equals("/api/seek")) {
                long ms = (long) num(q.get("ms"), -1);
                if (ms >= 0) h.seek(ms);
                send(out, 200, "text/plain", "OK\n".getBytes("UTF-8"));
            } else if (path.equals("/api/control")) {
                String c = q.get("cmd");
                String res = c != null && c.matches("playpause|nextitem|previtem|volumeup|volumedown|play|pause") ? h.control(c) : "bad";
                send(out, 200, "text/plain", (res.isEmpty() ? "OK" : res).getBytes("UTF-8"));
            } else {
                if (path.equals("/")) path = "/index.html";
                if (path.contains("..")) { send(out, 404, "text/plain", new byte[0]); return; }
                InputStream a;
                try { a = assets.open(path.substring(1)); } catch (IOException e) { send(out, 404, "text/plain", "Not found\n".getBytes("UTF-8")); return; }
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[16384]; int k;
                while ((k = a.read(buf)) > 0) bo.write(buf, 0, k);
                a.close();
                send(out, 200, mime(path), bo.toByteArray());
            }
        } catch (Exception e) {
        } finally { try { s.close(); } catch (IOException e) {} }
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private static void send(OutputStream o, int code, String type, byte[] b) throws IOException {
        String st = code == 200 ? "OK" : code == 404 ? "Not Found" : "Bad Request";
        String hd = "HTTP/1.1 " + code + " " + st + "\r\nContent-Type: " + type + "\r\nContent-Length: " + b.length
                + "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
        o.write(hd.getBytes("UTF-8")); o.write(b); o.flush();
    }
}
