package app.dash.air;

/** Small Base64 codec (android.util.Base64 is missing on desktop and java.util.Base64 needs Android 8). */
public final class B64 {
    private static final char[] A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();
    private B64() {}

    public static String enc(byte[] b, boolean pad) {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < b.length; i += 3) {
            int n = (b[i] & 255) << 16 | (i + 1 < b.length ? (b[i + 1] & 255) << 8 : 0) | (i + 2 < b.length ? b[i + 2] & 255 : 0);
            s.append(A[n >> 18 & 63]).append(A[n >> 12 & 63]);
            if (i + 1 < b.length) s.append(A[n >> 6 & 63]); else if (pad) s.append('=');
            if (i + 2 < b.length) s.append(A[n & 63]); else if (pad) s.append('=');
        }
        return s.toString();
    }

    public static byte[] dec(String s) {
        java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
        int buf = 0, bits = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i); int v;
            if (c >= 'A' && c <= 'Z') v = c - 'A'; else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
            else if (c >= '0' && c <= '9') v = c - '0' + 52; else if (c == '+') v = 62; else if (c == '/') v = 63; else continue;
            buf = buf << 6 | v; bits += 6;
            if (bits >= 8) { bits -= 8; o.write(buf >> bits & 255); }
        }
        return o.toByteArray();
    }
}
