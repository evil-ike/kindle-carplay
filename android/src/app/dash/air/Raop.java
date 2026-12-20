package app.dash.air;

import java.io.*;
import java.math.BigInteger;
import java.net.*;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.spec.RSAPrivateKeySpec;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * AirPlay 1 (RAOP) audio receiver: RTSP control, encrypted ALAC over RTP/UDP, metadata, artwork and progress.
 * Platform-neutral: Android supplies the audio output and the Bonjour advertisement.
 */
public final class Raop {
    public interface AudioOut {
        void start();
        void write(short[] pcm, int samplesPerChannel); // interleaved stereo, blocks until played
        void setGain(float g);
        void flush();
        void stop();
        long unplayed(); // frames written but not heard yet
    }
    public interface Listener {
        void onClient(String ip, String dacpId, String activeRemote, String name);
        void onMeta(String title, String artist, String album);
        void onArt(byte[] data, String mime);
        void onProgress(double posSec, double durSec);
        void onPosition(double posSec); // where the song really is at the speaker, every ~0.4 s
        void onPlaying(boolean playing);
        void onVolume(float gain);
        void onDisconnect();
        void log(String msg);
    }

    public static final int FRAMES = 352;
    private final byte[] hw;
    private final AudioOut out;
    private final Listener ls;
    private ServerSocket server;
    private volatile Session current;
    private volatile boolean running;
    private final BigInteger n = new BigInteger(AirKey.N, 16), d = new BigInteger(AirKey.D, 16);

    public Raop(byte[] hwAddr, AudioOut out, Listener ls) { this.hw = hwAddr; this.out = out; this.ls = ls; }

    /** Text records to advertise with the _raop._tcp service. */
    public static Map<String, String> txt() {
        Map<String, String> t = new LinkedHashMap<String, String>();
        t.put("txtvers", "1"); t.put("ch", "2"); t.put("cn", "0,1"); t.put("da", "true"); t.put("et", "0,1");
        t.put("md", "0,1,2"); t.put("pw", "false"); t.put("sv", "false"); t.put("sr", "44100"); t.put("ss", "16");
        t.put("tp", "UDP"); t.put("vn", "65537"); t.put("vs", "105.1"); t.put("am", "Dash1,1"); t.put("sf", "0x4"); t.put("ek", "1"); t.put("fv", "76400.10");
        return t;
    }
    public static String serviceName(byte[] hw, String name) {
        StringBuilder s = new StringBuilder();
        for (byte b : hw) s.append(String.format("%02X", b & 255));
        return s + "@" + name;
    }

    public int start(int port) throws IOException {
        server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(port));
        running = true;
        Thread t = new Thread(new Runnable() { public void run() { acceptLoop(); } }, "raop-accept");
        t.setDaemon(true); t.start();
        return server.getLocalPort();
    }

    public void stop() {
        running = false;
        try { server.close(); } catch (Exception e) {}
        Session s = current; if (s != null) s.close();
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket sock = server.accept();
                sock.setTcpNoDelay(true);
                Thread t = new Thread(new Runnable() { public void run() { handle(sock); } }, "raop-rtsp");
                t.setDaemon(true); t.start();
            } catch (IOException e) { if (running) ls.log("accept: " + e); }
        }
    }

    /* ------------------------------------------------------------------ RTSP */

    private static String line(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder(); int c;
        while ((c = in.read()) != -1) { if (c == '\n') break; if (c != '\r') sb.append((char) c); }
        if (c == -1 && sb.length() == 0) return null;
        return sb.toString();
    }

    private void handle(Socket sock) {
        Session s = null;
        try {
            InputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream os = sock.getOutputStream();
            while (running) {
                String req = line(in);
                if (req == null) break;
                if (req.isEmpty()) continue;
                Map<String, String> h = new HashMap<String, String>();
                String l;
                while ((l = line(in)) != null && !l.isEmpty()) {
                    int i = l.indexOf(':');
                    if (i > 0) h.put(l.substring(0, i).trim().toLowerCase(Locale.US), l.substring(i + 1).trim());
                }
                int len = h.containsKey("content-length") ? Integer.parseInt(h.get("content-length")) : 0;
                byte[] body = new byte[len];
                int r = 0; while (r < len) { int k = in.read(body, r, len - r); if (k < 0) throw new EOFException(); r += k; }
                String method = req.split(" ")[0];
                StringBuilder resp = new StringBuilder();
                byte[] respBody = null;
                int status = 200;
                if (s == null && !method.equals("OPTIONS") && !method.startsWith("GET") && !method.startsWith("POST")) {
                    s = newSession(sock, h);
                }
                if (method.equals("OPTIONS")) {
                    resp.append("Public: ANNOUNCE, SETUP, RECORD, PAUSE, FLUSH, TEARDOWN, OPTIONS, GET_PARAMETER, SET_PARAMETER\r\n");
                } else if (method.equals("ANNOUNCE")) {
                    s.announce(new String(body, "UTF-8"));
                } else if (method.equals("SETUP")) {
                    resp.append("Transport: ").append(s.setup(h.get("transport"))).append("\r\nSession: 1\r\n");
                } else if (method.equals("RECORD")) {
                    resp.append("Audio-Latency: 11025\r\n");
                    s.record();
                } else if (method.equals("FLUSH")) {
                    s.flush();
                } else if (method.equals("SET_PARAMETER")) {
                    s.setParam(h.get("content-type"), body);
                } else if (method.equals("GET_PARAMETER")) {
                    respBody = ("volume: " + String.format(Locale.US, "%.6f", s.volumeDb) + "\r\n").getBytes("UTF-8");
                    resp.append("Content-Type: text/parameters\r\n");
                } else if (method.equals("TEARDOWN")) {
                    s.close(); if (current == s) { current = null; ls.onDisconnect(); }
                    resp.append("Connection: close\r\n");
                } else {
                    status = 501;
                }
                String ch = h.get("apple-challenge");
                if (ch != null) resp.append("Apple-Response: ").append(challenge(ch, sock.getLocalAddress())).append("\r\n");
                StringBuilder full = new StringBuilder();
                full.append("RTSP/1.0 ").append(status).append(status == 200 ? " OK" : " Not Implemented").append("\r\n");
                full.append("CSeq: ").append(h.containsKey("cseq") ? h.get("cseq") : "0").append("\r\n");
                full.append("Audio-Jack-Status: connected; type=analog\r\nServer: AirTunes/105.1\r\n");
                full.append(resp);
                if (respBody != null) full.append("Content-Length: ").append(respBody.length).append("\r\n");
                full.append("\r\n");
                os.write(full.toString().getBytes("UTF-8"));
                if (respBody != null) os.write(respBody);
                os.flush();
                if (method.equals("TEARDOWN")) break;
            }
        } catch (Exception e) {
            ls.log("rtsp: " + e);
        } finally {
            try { sock.close(); } catch (IOException e) {}
            if (s != null) { s.close(); if (current == s) { current = null; ls.onDisconnect(); } }
        }
    }

    private Session newSession(Socket sock, Map<String, String> h) {
        Session old = current;
        if (old != null) old.close();
        Session s = new Session(sock.getInetAddress());
        current = s;
        String name = h.get("x-apple-client-name");
        ls.onClient(sock.getInetAddress().getHostAddress(), h.get("dacp-id"), h.get("active-remote"), name);
        return s;
    }

    private String challenge(String b64, InetAddress local) throws Exception {
        byte[] c = B64.dec(b64);
        byte[] ip = local.getAddress();
        if (local instanceof Inet6Address) { // IPv4-mapped addresses count as IPv4
            byte[] a = ip; boolean mapped = true;
            for (int i = 0; i < 10; i++) if (a[i] != 0) mapped = false;
            if (mapped && (a[10] & 255) == 255 && (a[11] & 255) == 255) ip = Arrays.copyOfRange(a, 12, 16);
        }
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        b.write(c); b.write(ip); b.write(hw);
        while (b.size() < 32) b.write(0);
        byte[] data = b.toByteArray();
        // PKCS#1 v1.5 type-1 padding, then raw RSA with the private exponent
        int k = 256;
        byte[] em = new byte[k];
        em[0] = 0; em[1] = 1;
        for (int i = 2; i < k - data.length - 1; i++) em[i] = (byte) 0xff;
        em[k - data.length - 1] = 0;
        System.arraycopy(data, 0, em, k - data.length, data.length);
        byte[] sig = new BigInteger(1, em).modPow(d, n).toByteArray();
        if (sig.length > k) sig = Arrays.copyOfRange(sig, sig.length - k, sig.length);
        if (sig.length < k) { byte[] p = new byte[k]; System.arraycopy(sig, 0, p, k - sig.length, sig.length); sig = p; }
        return B64.enc(sig, false);
    }

    private byte[] rsaOaep(byte[] enc) throws Exception {
        PrivateKey pk = KeyFactory.getInstance("RSA").generatePrivate(new RSAPrivateKeySpec(n, d));
        Cipher c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-1AndMGF1Padding");
        c.init(Cipher.DECRYPT_MODE, pk);
        return c.doFinal(enc);
    }

    /* ------------------------------------------------------------------ session */

    private final class Session {
        final InetAddress client;
        volatile boolean open = true;
        byte[] aesKey, aesIv;
        Alac alac;
        boolean pcmL16;
        DatagramSocket data, control, timing;
        int clientControl, clientTiming;
        volatile double volumeDb = -15;
        // jitter buffer
        final short[][] ring = new short[1024][];
        final int[] ringSeq = new int[1024];
        final long[] ringTs = new long[1024];
        final Object lock = new Object();
        int nextSeq = -1, buffered = 0, lastRecv = -1;
        volatile long lastPacket = 0;
        volatile boolean playing = false;
        volatile boolean flushed = false;
        long progStart, progEnd;

        Session(InetAddress c) { client = c; }

        void announce(String sdp) throws Exception {
            int[] fmtp = null;
            for (String l : sdp.split("\r?\n")) {
                if (l.startsWith("a=rsaaeskey:")) aesKey = rsaOaep(B64.dec(l.substring(12).trim()));
                else if (l.startsWith("a=aesiv:")) aesIv = B64.dec(l.substring(8).trim());
                else if (l.startsWith("a=rtpmap:") && l.contains("L16")) pcmL16 = true;
                else if (l.startsWith("a=fmtp:")) {
                    String[] p = l.substring(7).trim().split("\\s+");
                    fmtp = new int[p.length];
                    for (int i = 0; i < p.length; i++) fmtp[i] = Integer.parseInt(p[i]);
                }
            }
            if (fmtp != null && fmtp.length >= 8) alac = new Alac(fmtp[1], fmtp[3], fmtp[4], fmtp[5], fmtp[6], fmtp[7]);
            else alac = new Alac(FRAMES, 16, 40, 10, 14, 2);
            ls.log("announce: " + (aesKey != null ? "encrypted" : "plain") + (pcmL16 ? " pcm" : " alac " + Arrays.toString(fmtp)));
        }

        String setup(String transport) throws Exception {
            for (String p : transport.split(";")) {
                if (p.startsWith("control_port=")) clientControl = Integer.parseInt(p.substring(13));
                if (p.startsWith("timing_port=")) clientTiming = Integer.parseInt(p.substring(12));
            }
            data = new DatagramSocket(); control = new DatagramSocket(); timing = new DatagramSocket();
            thread("raop-data", new Runnable() { public void run() { dataLoop(); } });
            thread("raop-control", new Runnable() { public void run() { controlLoop(); } });
            thread("raop-timing", new Runnable() { public void run() { timingLoop(); } });
            thread("raop-play", new Runnable() { public void run() { playLoop(); } });
            return "RTP/AVP/UDP;unicast;mode=record;server_port=" + data.getLocalPort() + ";control_port=" + control.getLocalPort()
                    + ";timing_port=" + timing.getLocalPort();
        }

        void record() { flushed = false; }

        void flush() {
            synchronized (lock) { Arrays.fill(ring, null); buffered = 0; nextSeq = -1; lastRecv = -1; flushed = true; }
            out.flush();
            setPlaying(false);
        }

        void setParam(String type, byte[] body) throws Exception {
            if (type == null) return;
            if (type.startsWith("text/parameters")) {
                for (String l : new String(body, "UTF-8").split("\r?\n")) {
                    if (l.startsWith("volume:")) {
                        volumeDb = Double.parseDouble(l.substring(7).trim());
                        float lin = volumeDb <= -30 ? 0f : (float) ((volumeDb + 30) / 30.0);
                        float g = (float) Math.min(1.0, Math.pow(lin, 1.5));
                        out.setGain(g); ls.onVolume(g);
                    } else if (l.startsWith("progress:")) {
                        String[] p = l.substring(9).trim().split("/");
                        long st = Long.parseLong(p[0]), cur = Long.parseLong(p[1]), en = Long.parseLong(p[2]);
                        progStart = st; progEnd = en;
                        ls.onProgress(((cur - st) & 0xffffffffL) / 44100.0, ((en - st) & 0xffffffffL) / 44100.0);
                    }
                }
            } else if (type.startsWith("application/x-dmap-tagged")) {
                Map<String, String> m = new HashMap<String, String>();
                dmap(body, 0, body.length, m);
                ls.onMeta(m.get("minm"), m.get("asar"), m.get("asal"));
            } else if (type.startsWith("image/")) {
                ls.onArt(body.length > 0 && !type.contains("none") ? body : null, type);
            }
        }

        void dmap(byte[] b, int off, int end, Map<String, String> m) throws Exception {
            while (off + 8 <= end) {
                String tag = new String(b, off, 4, "ISO-8859-1");
                int len = ((b[off + 4] & 255) << 24) | ((b[off + 5] & 255) << 16) | ((b[off + 6] & 255) << 8) | (b[off + 7] & 255);
                int s = off + 8;
                if (len < 0 || s + len > end) return;
                if (tag.equals("mlit") || tag.equals("mlcl") || tag.equals("cmst")) dmap(b, s, s + len, m);
                else if (tag.equals("minm") || tag.equals("asar") || tag.equals("asal")) m.put(tag, new String(b, s, len, "UTF-8"));
                off = s + len;
            }
        }

        void setPlaying(boolean p) { if (p != playing) { playing = p; ls.onPlaying(p); } }

        void thread(String name, Runnable r) { Thread t = new Thread(r, name); t.setDaemon(true); t.start(); }

        /* --- audio packets in --- */
        void dataLoop() {
            byte[] buf = new byte[2048];
            DatagramPacket pk = new DatagramPacket(buf, buf.length);
            Cipher aes = null; SecretKeySpec key = null;
            short[] pcm = new short[FRAMES * 2 * 2];
            try {
                if (aesKey != null) { aes = Cipher.getInstance("AES/CBC/NoPadding"); key = new SecretKeySpec(aesKey, "AES"); }
                while (open) {
                    pk.setLength(buf.length);
                    data.receive(pk);
                    try { handleAudio(buf, 0, pk.getLength(), aes, key, pcm); }
                    catch (RuntimeException bad) { ls.log("bad packet: " + bad); }
                }
            } catch (Exception e) { if (open) ls.log("data: " + e); }
        }

        void handleAudio(byte[] buf, int off, int len, Cipher aes, SecretKeySpec key, short[] pcm) throws Exception {
            int type = buf[off + 1] & 0x7f;
            if (type == 0x56) { off += 4; len -= 4; type = buf[off + 1] & 0x7f; } // resent packet
            if (type != 0x60 || len < 12) return;
            int seq = ((buf[off + 2] & 255) << 8) | (buf[off + 3] & 255);
            long rtpTs = ((buf[off + 4] & 255L) << 24) | ((buf[off + 5] & 255) << 16) | ((buf[off + 6] & 255) << 8) | (buf[off + 7] & 255);
            int plen = len - 12;
            byte[] payload = new byte[plen];
            System.arraycopy(buf, off + 12, payload, 0, plen);
            if (aes != null) {
                int enc = plen & ~15;
                if (enc > 0) {
                    aes.init(Cipher.DECRYPT_MODE, key, new IvParameterSpec(aesIv));
                    byte[] dec = aes.doFinal(payload, 0, enc);
                    System.arraycopy(dec, 0, payload, 0, enc);
                }
            }
            int nS;
            if (pcmL16) { // big-endian 16-bit stereo
                nS = Math.min(plen / 4, pcm.length / 2);
                for (int i = 0; i < nS * 2; i++) pcm[i] = (short) (((payload[2 * i] & 255) << 8) | (payload[2 * i + 1] & 255));
            } else nS = alac.decode(payload, plen, pcm);
            short[] frame = Arrays.copyOf(pcm, nS * 2);
            lastPacket = System.currentTimeMillis();
            synchronized (lock) {
                if (flushed) flushed = false;
                if (nextSeq < 0) nextSeq = seq;
                int ahead = (seq - nextSeq) & 0xffff;
                if (ahead >= 0x8000) return; // late packet, already played
                if (ahead >= 1024) { Arrays.fill(ring, null); buffered = 0; nextSeq = seq; lastRecv = -1; } // way ahead: resync
                int i = seq & 1023;
                if (ring[i] == null) buffered++;
                ring[i] = frame; ringSeq[i] = seq; ringTs[i] = rtpTs;
                // ask again for anything skipped since the newest packet we had
                if (lastRecv >= 0) {
                    int gap = (seq - lastRecv - 1) & 0xffff;
                    if (gap > 0 && gap < 64) resend((lastRecv + 1) & 0xffff, gap);
                }
                if (lastRecv < 0 || (((seq - lastRecv) & 0xffff) < 0x8000)) lastRecv = seq;
                lock.notifyAll();
            }
        }

        void resend(int seq, int count) {
            if (clientControl == 0) return;
            byte[] p = {(byte) 0x80, (byte) 0xd5, 0, 1, (byte) (seq >> 8), (byte) seq, (byte) (count >> 8), (byte) count};
            try { control.send(new DatagramPacket(p, p.length, client, clientControl)); } catch (IOException e) {}
        }

        /* --- playback with a small jitter buffer --- */
        void playLoop() {
            final int START_FILL = 100;   // ~0.8 s before starting
            final int MAX_FILL = 600;     // ~4.8 s: drop to catch up if the clock drifts
            short[] silence = new short[FRAMES * 2];
            boolean started = false;
            long lastTs = -1; int count = 0;
            out.start();
            try {
                while (open) {
                    short[] f = null; long fTs = -1;
                    synchronized (lock) {
                        if (!started) {
                            while (open && buffered < START_FILL) {
                                lock.wait(200);
                                if (buffered == 0 && System.currentTimeMillis() - lastPacket > 1500) setPlaying(false);
                                if (buffered > 0 && System.currentTimeMillis() - lastPacket > 400) break; // short clip
                            }
                            if (!open) break;
                            if (buffered == 0) continue;
                            started = true;
                        }
                        if (buffered == 0) {
                            started = false;
                            if (System.currentTimeMillis() - lastPacket > 1500) setPlaying(false);
                            continue;
                        }
                        while (buffered > MAX_FILL) { drop(); }
                        int i = nextSeq & 1023;
                        if (ring[i] != null && ringSeq[i] == nextSeq) { f = ring[i]; fTs = ringTs[i]; ring[i] = null; buffered--; }
                        else {
                            // missing: wait briefly for a resend, then play silence in its place
                            lock.wait(30);
                            if (ring[i] != null && ringSeq[i] == nextSeq) { f = ring[i]; fTs = ringTs[i]; ring[i] = null; buffered--; }
                        }
                        nextSeq = (nextSeq + 1) & 0xffff;
                    }
                    setPlaying(true);
                    out.write(f != null ? f : silence, f != null ? f.length / 2 : FRAMES);
                    lastTs = fTs >= 0 ? fTs : lastTs >= 0 ? lastTs + FRAMES : -1;
                    if (++count % 50 == 0 && lastTs >= 0 && progEnd != 0) {
                        long heard = lastTs + FRAMES - out.unplayed();
                        long d = (heard - progStart) & 0xffffffffL, len = (progEnd - progStart) & 0xffffffffL;
                        if (d <= len + 44100) ls.onPosition(d / 44100.0);
                    }
                }
            } catch (InterruptedException e) {
            } finally { out.stop(); }
        }

        void drop() {
            int i = nextSeq & 1023;
            if (ring[i] != null) { ring[i] = null; buffered--; }
            nextSeq = (nextSeq + 1) & 0xffff;
        }

        void controlLoop() {
            byte[] buf = new byte[2048];
            DatagramPacket pk = new DatagramPacket(buf, buf.length);
            try {
                Cipher aes = aesKey != null ? Cipher.getInstance("AES/CBC/NoPadding") : null;
                SecretKeySpec key = aesKey != null ? new SecretKeySpec(aesKey, "AES") : null;
                short[] pcm = new short[FRAMES * 2 * 2];
                while (open) {
                    pk.setLength(buf.length);
                    control.receive(pk);
                    int type = buf[1] & 0x7f;
                    if (type == 0x56) { // resent audio arrives here
                        try { handleAudio(buf, 0, pk.getLength(), aes, key, pcm); } catch (RuntimeException bad) { ls.log("bad resend: " + bad); }
                    }
                }
            } catch (Exception e) { if (open) ls.log("control: " + e); }
        }

        void timingLoop() {
            byte[] buf = new byte[128];
            DatagramPacket pk = new DatagramPacket(buf, buf.length);
            try {
                timing.setSoTimeout(3000);
                while (open) {
                    try {
                        pk.setLength(buf.length);
                        timing.receive(pk);
                        if ((buf[1] & 0x7f) == 0x52 && pk.getLength() >= 32) { // timing request: answer it
                            byte[] r = new byte[32];
                            r[0] = (byte) 0x80; r[1] = (byte) 0xd3; r[3] = 7;
                            System.arraycopy(buf, 24, r, 8, 8);
                            ntp(r, 16); ntp(r, 24);
                            timing.send(new DatagramPacket(r, 32, pk.getAddress(), pk.getPort()));
                        }
                    } catch (SocketTimeoutException te) {
                        if (clientTiming != 0) { // keep the sender's clock exchange alive
                            byte[] q = new byte[32];
                            q[0] = (byte) 0x80; q[1] = (byte) 0xd2; q[3] = 7; ntp(q, 24);
                            timing.send(new DatagramPacket(q, 32, client, clientTiming));
                        }
                    }
                }
            } catch (Exception e) { if (open) ls.log("timing: " + e); }
        }

        void ntp(byte[] b, int off) {
            long ms = System.currentTimeMillis();
            long sec = ms / 1000 + 2208988800L, frac = ((ms % 1000) << 32) / 1000;
            for (int i = 0; i < 4; i++) { b[off + i] = (byte) (sec >> (24 - 8 * i)); b[off + 4 + i] = (byte) (frac >> (24 - 8 * i)); }
        }

        void close() {
            if (!open) return;
            open = false;
            synchronized (lock) { lock.notifyAll(); }
            if (data != null) data.close();
            if (control != null) control.close();
            if (timing != null) timing.close();
            setPlaying(false);
        }
    }
}
