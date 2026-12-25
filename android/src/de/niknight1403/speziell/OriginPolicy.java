package de.niknight1403.speziell;

import java.net.URI;

/** Fixed, exact HTTPS origin; no dynamic host configuration or broad suffix matching. */
public final class OriginPolicy {
    public static final String HOST = "speziell-production.up.railway.app";
    public static final String ORIGIN = "https://" + HOST;
    private OriginPolicy() {}
    public static boolean allowed(String candidate) {
        if (candidate == null || candidate.length() > 8192) return false;
        try {
            URI uri = URI.create(candidate);
            return "https".equalsIgnoreCase(uri.getScheme()) && HOST.equalsIgnoreCase(uri.getHost())
                && uri.getRawUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
        } catch (IllegalArgumentException ex) { return false; }
    }
}
