package app.carbonmodellab.study;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Pattern;

/** Only a user-confirmed Tailscale HTTPS origin is eligible to host a classroom. */
final class Endpoint {
    private static final String LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
    private static final Pattern TAIL = Pattern.compile(LABEL + "\\." + LABEL + "\\.ts\\.net");
    static URI origin(String raw) {
        if (raw == null || raw.length() > 400) return null;
        try {
            String s = raw.trim();
            URI u = new URI(s.contains("://") ? s : "https://" + s);
            String host = u.getHost();
            if (host == null || !"https".equalsIgnoreCase(u.getScheme()) || u.getRawUserInfo() != null
                || !TAIL.matcher(host.toLowerCase(Locale.ROOT)).matches() || u.getRawQuery() != null
                || u.getRawAuthority().endsWith(":")) return null;
            int port = u.getPort();
            if (port != -1 && port != 443 && (port < 1024 || port > 65535)) return null;
            String path = u.getRawPath();
            if (!("".equals(path) || "/".equals(path) || "/install".equals(path)
                    || "/install/".equals(path) || "/install/CML-Android.apk".equals(path))) return null;
            return new URI("https", null, host.toLowerCase(Locale.ROOT), port == 443 ? -1 : port, "/", null, null);
        } catch (Exception ignored) { return null; }
    }
    static boolean login(String raw) {
        try{
            URI u=new URI(raw);
            return "https".equals(u.getScheme()) && "login.tailscale.com".equals(u.getRawAuthority())
                && u.getRawFragment()==null && u.getRawPath().startsWith("/") && raw.length()<4097;
        }catch(Exception ignored){return false;}
    }
    static boolean same(URI home, String url) {
        if (home == null || url == null || url.indexOf('\\') >= 0) return false;
        try {
            URI to = new URI(url);
            return "https".equalsIgnoreCase(to.getScheme()) && to.getRawUserInfo() == null
                && home.getHost().equalsIgnoreCase(to.getHost()) && !to.getRawAuthority().endsWith(":")
                && (home.getPort() == -1 ? 443 : home.getPort()) == (to.getPort() == -1 ? 443 : to.getPort());
        } catch (Exception ignored) { return false; }
    }
    static boolean download(URI home, String url) {
        if (!same(home, url)) return false;
        URI u = URI.create(url);
        String path = u.getRawPath();
        return path.equals(u.normalize().getRawPath()) && u.getRawFragment() == null
            && path.matches("/api/(?:file|export|preview|classroom/photo|flow)/[a-zA-Z0-9_./-]+");
    }
    static String filename(String input) {
        String clean = input == null ? "" : input.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069]", "_").trim();
        if (clean.isEmpty() || clean.equals(".") || clean.equals("..")) return "CML-download";
        return clean.length() > 140 ? clean.substring(0,140) : clean;
    }
}
