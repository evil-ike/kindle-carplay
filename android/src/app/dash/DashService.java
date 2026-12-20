package app.dash;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Map;

import app.dash.air.Raop;
import app.dash.car.R;
import app.dash.core.Hub;
import app.dash.core.WebServer;

/** Keeps the AirPlay receiver, the local web server and location running while the app is open. */
public class DashService extends Service {
    private volatile long lastHeard;
    static final String TAG = "Dash";
    public static final int WEB_PORT = 8080;
    static boolean running;

    private Raop raop;
    private WebServer web;
    private NsdManager nsd;
    private NsdManager.RegistrationListener reg;
    private NsdManager.DiscoveryListener dacpDisc;
    private WifiManager.WifiLock wifiLock;
    private WifiManager.MulticastLock mcLock;
    private PowerManager.WakeLock wake;
    private LocationManager lm;
    private LocationListener locL;
    private final Hub hub = Hub.I;
    private String advName; private int advPort; private String lastIp = "";
    private String hotspotSsid = "";
    /** When the tablet has no Wi-Fi, keep trying to rejoin the iPhone hotspot so it connects as soon as it's turned on. */
    private final Runnable rejoin = new Runnable() { public void run() {
        try {
            if (hub.ip.isEmpty()) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (!wm.isWifiEnabled()) wm.setWifiEnabled(true);
                boolean found = false;
                if (!hotspotSsid.isEmpty() && wm.getConfiguredNetworks() != null)
                    for (android.net.wifi.WifiConfiguration c : wm.getConfiguredNetworks())
                        if (c.SSID != null && c.SSID.replace("\"", "").equals(hotspotSsid)) { wm.enableNetwork(c.networkId, false); found = true; }
                wm.reconnect();
                if (!found) wm.startScan();
            }
        } catch (Exception e) {}
        main.postDelayed(this, 8000);
    } };
    private final android.os.Handler main = new android.os.Handler();
    private final BroadcastReceiver netRx = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            main.removeCallbacks(netCheck); main.removeCallbacks(rejoin); main.postDelayed(netCheck, 1500);
        }
    };
    private final Runnable netCheck = new Runnable() { public void run() {
        refreshIp();
        if (!hub.ip.equals(lastIp)) {
            lastIp = hub.ip;
            if (hub.ip.isEmpty()) hub.log("Wi-Fi disconnected");
            else {
                if (hub.ip.startsWith("172.20.10.") && !hub.ssid.isEmpty() && !hub.ssid.equals(hotspotSsid)) {
                    hotspotSsid = hub.ssid; getSharedPreferences("dash", MODE_PRIVATE).edit().putString("hotspotSsid", hotspotSsid).apply();
                }
                hub.log("On Wi-Fi " + (hub.ssid.isEmpty() ? "" : "\"" + hub.ssid + "\" ") + "as " + hub.ip
                        + (hub.ip.startsWith("172.20.10.") ? " (iPhone hotspot)" : ""));
                if (advName != null) { unadvertise(); advertise(advName, advPort); } // announce again on the new network
            }
        }
    } };

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) { return START_STICKY; }

    @Override public void onCreate() {
        super.onCreate();
        running = true;
        goForeground();
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "dash:wifi"); wifiLock.acquire();
        mcLock = wm.createMulticastLock("dash:mdns"); mcLock.setReferenceCounted(false); mcLock.acquire();
        wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "dash:cpu"); wake.acquire();

        SharedPreferences sp = getSharedPreferences("dash", MODE_PRIVATE);
        hub.airName = sp.getString("airName", "Dash");
        byte[] hw = hwAddr(sp);

        web = new WebServer(new WebServer.Assets() {
            public InputStream open(String p) throws IOException { return getAssets().open("web/" + p); }
        });
        try { web.start(WEB_PORT); } catch (IOException e) { Log.e(TAG, "web", e); }
        final SharedPreferences prefs = sp;
        hub.bootStart = sp.getBoolean("bootStart", true);
        web.prefs = new Runnable() { public void run() { prefs.edit().putBoolean("bootStart", hub.bootStart).apply(); } };
        hotspotSsid = sp.getString("hotspotSsid", "");
        main.postDelayed(rejoin, 10000);
        hub.relink = relink; main.postDelayed(remoteWatch, 10000);

        raop = new Raop(hw, new TrackOut(), new Raop.Listener() {
            public void onClient(String ip, String dacpId, String ar, String name) {
                hub.log((name != null ? name : "iPhone") + " connected over AirPlay");
                hub.connected = true; hub.phoneIp = ip; hub.dacpId = dacpId; hub.activeRemote = ar; hub.device = name;
                hub.dacpPort = 0; hub.dacpHost = null;
                findRemote(dacpId);
            }
            public void onMeta(String t, String ar, String al) { hub.title = t; hub.artist = ar; hub.album = al; hub.songChanged(t, ar); }
            public void onArt(byte[] d, String mime) { hub.art = d; hub.artMime = mime; hub.artVer++; }
            public void onProgress(double p, double d) {
                hub.dur = d;
                long now = System.currentTimeMillis();
                if (now - lastHeard > 3000) { hub.pos = p; hub.posAt = now; } // the real speaker position wins when we have it
            }
            public void onPosition(double p) { lastHeard = hub.posAt = System.currentTimeMillis(); hub.pos = p; }
            public void onPlaying(boolean p) {
                if (p == hub.playing) return;
                long now = System.currentTimeMillis();
                if (!p && hub.posAt > 0) { hub.pos += (now - hub.posAt) / 1000.0; }
                hub.posAt = now; hub.playing = p;
            }
            public void onVolume(float g) {}
            public void onDisconnect() {
                hub.log("iPhone stopped AirPlay");
                hub.connected = false; hub.playing = false; hub.title = null; hub.artist = null; hub.album = null;
                hub.art = null; hub.dur = 0; hub.pos = 0; hub.dacpPort = 0;
                stopDacp();
            }
            public void log(String m) { Log.i(TAG, m); if (!m.startsWith("bad")) hub.log(m); }
        });
        try {
            int port = raop.start(5000);
            advertise(Raop.serviceName(hw, hub.airName), port);
        } catch (IOException e) {
            try { advertise(Raop.serviceName(hw, hub.airName), raop.start(0)); } catch (IOException e2) { Log.e(TAG, "raop", e2); }
        }
        startLocation();
        registerReceiver(netRx, new IntentFilter(ConnectivityManager.CONNECTIVITY_ACTION));
        main.post(netCheck);
    }

    static byte[] hwAddr(SharedPreferences sp) {
        String h = sp.getString("hw", null);
        byte[] b = new byte[6];
        if (h != null && h.length() == 12) {
            for (int i = 0; i < 6; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16);
            return b;
        }
        new SecureRandom().nextBytes(b);
        b[0] = (byte) ((b[0] & 0xfc) | 0x02); // locally administered
        StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02X", x & 255));
        sp.edit().putString("hw", s.toString()).apply();
        return b;
    }

    void refreshIp() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            String id = wm.getConnectionInfo() != null ? wm.getConnectionInfo().getSSID() : null;
            hub.ssid = id == null || id.contains("unknown ssid") ? "" : id.replace("\"", "");
        } catch (Exception e) { hub.ssid = ""; }
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses()))
                    if (a instanceof Inet4Address) { hub.ip = a.getHostAddress(); return; }
            }
        } catch (Exception e) {}
        hub.ip = "";
    }

    /* ---- Bonjour ---- */
    private void unadvertise() {
        try { if (reg != null) nsd.unregisterService(reg); } catch (Exception e) {}
        reg = null;
    }
    private void advertise(String name, int port) {
        advName = name; advPort = port;
        nsd = (NsdManager) getSystemService(Context.NSD_SERVICE);
        NsdServiceInfo si = new NsdServiceInfo();
        si.setServiceName(name); si.setServiceType("_raop._tcp"); si.setPort(port);
        for (Map.Entry<String, String> e : Raop.txt().entrySet()) si.setAttribute(e.getKey(), e.getValue());
        reg = new NsdManager.RegistrationListener() {
            public void onServiceRegistered(NsdServiceInfo s) { hub.airState = 1; hub.log("AirPlay ready as \"" + hub.airName + "\""); }
            public void onRegistrationFailed(NsdServiceInfo s, int err) { hub.airState = -1; hub.log("AirPlay could not start (error " + err + ")"); }
            public void onServiceUnregistered(NsdServiceInfo s) {}
            public void onUnregistrationFailed(NsdServiceInfo s, int err) {}
        };
        nsd.registerService(si, NsdManager.PROTOCOL_DNS_SD, reg);
    }

    /** Finds the phone's remote-control service (iTunes_Ctrl_<DACP-ID>) so play/pause/skip work. */
    private void findRemote(final String dacpId) {
        stopDacp();
        if (dacpId == null || nsd == null) return;
        final String want = "iTunes_Ctrl_" + dacpId;
        dacpDisc = new NsdManager.DiscoveryListener() {
            public void onStartDiscoveryFailed(String t, int e) {}
            public void onStopDiscoveryFailed(String t, int e) {}
            public void onDiscoveryStarted(String t) {}
            public void onDiscoveryStopped(String t) {}
            public void onServiceLost(NsdServiceInfo s) {}
            public void onServiceFound(NsdServiceInfo s) {
                if (!want.equalsIgnoreCase(s.getServiceName())) return;
                nsd.resolveService(s, new NsdManager.ResolveListener() {
                    public void onResolveFailed(NsdServiceInfo s2, int e) {
                        Log.w(TAG, "remote resolve failed " + e);
                        main.postDelayed(new Runnable() { public void run() { if (hub.connected && hub.dacpPort <= 0) findRemote(dacpId); } }, 1500);
                    }
                    public void onServiceResolved(NsdServiceInfo s2) {
                        hub.dacpHost = s2.getHost() != null ? s2.getHost().getHostAddress() : hub.phoneIp;
                        if (hub.dacpPort != s2.getPort()) hub.log("Remote port " + s2.getPort());
                        hub.dacpPort = s2.getPort();
                        hub.log("Play/pause/skip linked to the phone");
                    }
                });
            }
        };
        nsd.discoverServices("_dacp._tcp", NsdManager.PROTOCOL_DNS_SD, dacpDisc);
    }
    private long lastRelink;
    /** Called when a button press fails or the port is unknown: search again (at most every 3 s). */
    private final Runnable relink = new Runnable() { public void run() {
        main.post(new Runnable() { public void run() {
            long now = System.currentTimeMillis();
            if (now - lastRelink < 3000 || hub.dacpId == null || !hub.connected) return;
            lastRelink = now; findRemote(hub.dacpId);
        } });
    } };
    /** While connected without a working remote port, keep looking every 10 s. */
    private final Runnable remoteWatch = new Runnable() { public void run() {
        if (hub.connected && hub.dacpPort <= 0) relink.run();
        main.postDelayed(this, 10000);
    } };
    private void stopDacp() {
        if (dacpDisc != null && nsd != null) { try { nsd.stopServiceDiscovery(dacpDisc); } catch (Exception e) {} }
        dacpDisc = null;
    }

    /* ---- tablet location (used only when the phone isn't sending any) ---- */
    private void startLocation() {
        lm = (LocationManager) getSystemService(LOCATION_SERVICE);
        locL = new LocationListener() {
            public void onLocationChanged(Location l) {
                hub.setLocation(l.getLatitude(), l.getLongitude(), l.hasSpeed() ? l.getSpeed() : -1,
                        l.hasAccuracy() ? l.getAccuracy() : -1, l.hasBearing() ? l.getBearing() : -1, "tablet");
            }
            public void onStatusChanged(String p, int s, Bundle b) {}
            public void onProviderEnabled(String p) {}
            public void onProviderDisabled(String p) {}
        };
        for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            try { if (lm.getAllProviders().contains(p)) lm.requestLocationUpdates(p, 2000, 0, locL); }
            catch (SecurityException e) { Log.w(TAG, "no location permission yet"); }
            catch (Exception e) {}
        }
    }
    void retryLocation() { if (lm != null && locL != null) { lm.removeUpdates(locL); startLocation(); } }

    /* ---- foreground notification (Android 8+ needs a channel) ---- */
    private void goForeground() {
        Notification.Builder b;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            Class<?> chC = Class.forName("android.app.NotificationChannel");
            Object ch = chC.getConstructor(String.class, CharSequence.class, int.class).newInstance("dash", "Dash", 2);
            NotificationManager.class.getMethod("createNotificationChannel", chC).invoke(nm, ch);
            b = Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, "dash");
        } catch (Exception e) {
            b = new Notification.Builder(this);
        }
        PendingIntent pi = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), 0);
        Notification n = b.setContentTitle("Dash is running").setContentText("Ready for AirPlay from your iPhone")
                .setSmallIcon(R.mipmap.ic_launcher).setContentIntent(pi).setOngoing(true).build();
        startForeground(1, n);
    }

    @Override public void onDestroy() {
        running = false;
        try { unregisterReceiver(netRx); } catch (Exception e) {}
        main.removeCallbacks(netCheck); main.removeCallbacks(rejoin); main.removeCallbacks(remoteWatch); hub.relink = null;
        unadvertise();
        stopDacp();
        if (raop != null) raop.stop();
        if (web != null) web.stop();
        if (lm != null && locL != null) lm.removeUpdates(locL);
        if (wifiLock.isHeld()) wifiLock.release();
        if (mcLock.isHeld()) mcLock.release();
        if (wake.isHeld()) wake.release();
        super.onDestroy();
    }

    /* ---- audio output ---- */
    final class TrackOut implements Raop.AudioOut {
        private AudioTrack track;
        private float gain = 0.5f;
        private long written;
        private final AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        private final AudioManager.OnAudioFocusChangeListener focus = new AudioManager.OnAudioFocusChangeListener() {
            public void onAudioFocusChange(int f) {}
        };
        public synchronized void start() {
            if (track != null) return;
            int min = AudioTrack.getMinBufferSize(44100, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
            track = new AudioTrack(AudioManager.STREAM_MUSIC, 44100, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(min * 4, 44100), AudioTrack.MODE_STREAM);
            track.setStereoVolume(gain, gain);
            am.requestAudioFocus(focus, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            track.play();
        }
        public void write(short[] pcm, int n) { AudioTrack t = track; if (t != null) { t.write(pcm, 0, n * 2); written += n; } }
        public long unplayed() {
            AudioTrack t = track; if (t == null) return 0;
            long u = written - (t.getPlaybackHeadPosition() & 0xffffffffL);
            return u < 0 || u > 5 * 44100 ? 0 : u;
        }
        public synchronized void setGain(float g) { gain = g; if (track != null) track.setStereoVolume(g, g); }
        public synchronized void flush() { if (track != null) { track.pause(); track.flush(); written = 0; track.play(); } }
        public synchronized void stop() {
            if (track == null) return;
            try { track.stop(); } catch (Exception e) {}
            track.release(); track = null; written = 0;
            am.abandonAudioFocus(focus);
        }
    }
}
