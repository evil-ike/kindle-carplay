package app.dash.air;

/**
 * Apple Lossless (ALAC) frame decoder for 16-bit mono/stereo, as sent by AirPlay senders.
 * Written from the published ALAC format (Apple open-sourced ALAC under Apache 2.0).
 */
public final class Alac {
    private final int frameLength, sampleSize, histMult, initHist, kMod, channels;
    private final int[] errA, errB, outA, outB;
    private final short[] coefA = new short[32], coefB = new short[32];
    private byte[] in; private int pos; // bit position

    /** fmtp values from the SDP: frameLength, bitDepth, pb (historymult), mb (initialhistory), kb (kmodifier), channels */
    public Alac(int frameLength, int sampleSize, int histMult, int initHist, int kMod, int channels) {
        this.frameLength = frameLength; this.sampleSize = sampleSize; this.histMult = histMult;
        this.initHist = initHist; this.kMod = kMod; this.channels = channels;
        errA = new int[frameLength]; errB = new int[frameLength]; outA = new int[frameLength]; outB = new int[frameLength];
    }

    private int bits(int n) { // n <= 32
        int v = 0;
        for (int i = 0; i < n; i++) {
            int byteIdx = pos >>> 3;
            int b = byteIdx < in.length ? (in[byteIdx] >> (7 - (pos & 7))) & 1 : 0;
            v = (v << 1) | b; pos++;
        }
        return v;
    }
    private int peek(int n) { int p = pos; int v = bits(n); pos = p; return v; }
    private static int sx(int v, int bits) { return (v << (32 - bits)) >> (32 - bits); }
    private static int sign(int v) { return v < 0 ? -1 : (v > 0 ? 1 : 0); }

    private int decodeValue(int readSampleSize, int k, int mask) {
        int x = 0;
        while (x <= 8 && bits(1) == 1) x++;
        if (x > 8) {
            int v = bits(readSampleSize);
            if (readSampleSize < 32) v &= (0xffffffff >>> (32 - readSampleSize));
            return v;
        }
        if (k != 1) {
            int extra = peek(k);
            x *= (((1 << k) - 1) & mask);
            if (extra > 1) { x += extra - 1; bits(k); } else bits(k - 1);
        }
        return x;
    }

    private void rice(int[] out, int size, int readSampleSize, int riceHistMult) {
        int history = initHist, signMod = 0, maskK = (1 << kMod) - 1;
        for (int i = 0; i < size; i++) {
            int k = 31 - Integer.numberOfLeadingZeros((history >> 9) + 3);
            if (k > kMod) k = kMod;
            int dv = decodeValue(readSampleSize, k, 0xffffffff) + signMod;
            int fv = (dv + 1) >>> 1;
            if ((dv & 1) != 0) fv = -fv;
            out[i] = fv; signMod = 0;
            history += dv * riceHistMult - ((history * riceHistMult) >> 9);
            if (dv > 0xffff) history = 0xffff;
            if (history < 128 && i + 1 < size) {
                signMod = 1;
                k = Integer.numberOfLeadingZeros(history) + ((history + 16) >> 6) - 24;
                int block = decodeValue(16, k, maskK);
                if (block > 0) {
                    int end = Math.min(size, i + 1 + block);
                    for (int j = i + 1; j < end; j++) out[j] = 0;
                    i += block;
                }
                if (block > 0xffff) signMod = 0;
                history = 0;
            }
        }
    }

    private static void predict(int[] err, int[] out, int size, int rss, short[] coef, int num, int quant) {
        out[0] = err[0];
        if (num == 0) { System.arraycopy(err, 1, out, 1, size - 1); return; }
        if (num == 31) { for (int i = 0; i < size - 1; i++) out[i + 1] = sx(out[i] + err[i + 1], rss); return; }
        for (int i = 0; i < num && i + 1 < size; i++) out[i + 1] = sx(out[i] + err[i + 1], rss);
        int base = 0;
        for (int i = num + 1; i < size; i++) {
            int sum = 0, ev = err[i];
            for (int j = 0; j < num; j++) sum += (out[base + num - j] - out[base]) * coef[j];
            int ov = ((1 << (quant - 1)) + sum) >> quant;
            ov = sx(ov + out[base] + ev, rss);
            out[base + num + 1] = ov;
            if (ev > 0) {
                for (int p = num - 1; p >= 0 && ev > 0; p--) {
                    int v = out[base] - out[base + num - p], s = sign(v);
                    coef[p] -= s; v *= s;
                    ev -= (v >> quant) * (num - p);
                }
            } else if (ev < 0) {
                for (int p = num - 1; p >= 0 && ev < 0; p--) {
                    int v = out[base] - out[base + num - p], s = -sign(v);
                    coef[p] -= s; v *= s;
                    ev -= (v >> quant) * (num - p);
                }
            }
            base++;
        }
    }

    /** Decodes one frame into interleaved 16-bit samples (always stereo out). Returns samples per channel. */
    public int decode(byte[] data, int len, short[] pcm) {
        in = len == data.length ? data : java.util.Arrays.copyOf(data, len); pos = 0;
        int ch = bits(3) + 1;
        bits(4); bits(12);
        int hasSize = bits(1), unc = bits(2), notComp = bits(1);
        int n = frameLength;
        if (hasSize == 1) n = bits(32);
        if (n > frameLength || n <= 0) n = Math.min(Math.max(n, 0), frameLength);
        int rss = sampleSize - unc * 8 + (ch - 1);
        if (notComp == 0) {
            int shift = bits(8), weight = bits(8);
            int[] pt = new int[2], pq = new int[2], rm = new int[2], pn = new int[2];
            for (int c = 0; c < ch; c++) {
                pt[c] = bits(4); pq[c] = bits(4); rm[c] = bits(3); pn[c] = bits(5);
                short[] cf = c == 0 ? coefA : coefB;
                for (int i = 0; i < pn[c]; i++) cf[i] = (short) bits(16);
            }
            if (unc > 0) for (int i = 0; i < n; i++) for (int c = 0; c < ch; c++) bits(unc * 8); // 16-bit streams never use this
            for (int c = 0; c < ch; c++) {
                int[] e = c == 0 ? errA : errB, o = c == 0 ? outA : outB;
                rice(e, n, rss, rm[c] * histMult / 4);
                predict(e, o, n, rss, c == 0 ? coefA : coefB, pn[c], pq[c]);
            }
            if (ch == 2) {
                for (int i = 0; i < n; i++) {
                    int l, r;
                    if (weight != 0) { int mid = outA[i], diff = outB[i]; r = mid - ((diff * weight) >> shift); l = r + diff; }
                    else { l = outA[i]; r = outB[i]; }
                    pcm[2 * i] = (short) l; pcm[2 * i + 1] = (short) r;
                }
            } else for (int i = 0; i < n; i++) pcm[2 * i] = pcm[2 * i + 1] = (short) outA[i];
        } else {
            for (int i = 0; i < n; i++) {
                int a = sx(bits(sampleSize), sampleSize), b = ch == 2 ? sx(bits(sampleSize), sampleSize) : a;
                pcm[2 * i] = (short) a; pcm[2 * i + 1] = (short) b;
            }
        }
        return n;
    }
}
