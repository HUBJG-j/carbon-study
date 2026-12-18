package app.carbonmodellab.study;
import java.net.URI;
public final class EndpointTest {
    public static void main(String[] args) throws Exception {
        URI valid = Endpoint.origin("  lab-one.example.ts.net:8443/#courses/1  ");
        if (valid == null || !"https://lab-one.example.ts.net:8443/".equals(valid.toString())) throw new AssertionError("normalize");
        for (String s : new String[]{"https://LAB-ONE.example.ts.net:8443/install", "lab-one.example.ts.net:8443/", "lab-one.example.ts.net:8443/install/CML-Android.apk"})
            if (!valid.equals(Endpoint.origin(s))) throw new AssertionError(s);
        String badAuthority=new URI("https","a.b.ts.net","other.invalid",-1,"/",null,null).toString();
        String hasCredentials=new URI("https","u:p","a.b.ts.net",-1,"/",null,null).toString();
        for (String s : new String[]{"https://host.invalid/","http://lab-one.example.ts.net","https://a.b.ts.net.evil.invalid",badAuthority,
            "https://a.b.ts.net:94444","https://a.b.ts.net:0","https://a.b.ts.net:/","file:///path","javascript:alert(1)","http://127.0.0.1",
            hasCredentials,"https://a.b.ts.net/query","https://a.b.ts.net/?sensitive","https://a.b.ts.net\\@other.invalid","https://a..ts.net"})
            if (Endpoint.origin(s)!=null) throw new AssertionError("accepted "+s);
        if (!Endpoint.same(valid,valid+"#library") || !Endpoint.same(valid,valid+"api/session") || !Endpoint.same(Endpoint.origin("a.b.ts.net:443"),"https://a.b.ts.net/api/state"))throw new AssertionError("expected origin");
        for(String s:new String[]{"https://lab-one.example.ts.net:9443/","https://lab-two.example.ts.net:8443/","https://elsewhere.invalid/","file:///data","content://remote/file","intent://open","#today","http://lab-one.example.ts.net:8443/"})
            if(Endpoint.same(valid,s))throw new AssertionError("origin jump "+s);
        if(!Endpoint.download(valid,valid+"api/export/some-file/json?head=abc") || !Endpoint.download(valid,valid+"api/flow/sample?branch=node&download=1") || Endpoint.download(valid,valid+"api/settings")
            ||Endpoint.download(valid,valid+"api/file/../settings") || Endpoint.download(valid,valid+"api/file/%2E%2e/settings")
            ||Endpoint.download(valid,valid+"install/CML-Android.apk"))throw new AssertionError("download scope");
        if(Endpoint.filename("foo/../q.txt").contains("/"))throw new AssertionError("filename");
        if(!Endpoint.login("https://login.tailscale.com/a/example")||Endpoint.login("https://login.tailscale.com.example.org/a/example")||Endpoint.login("http://login.tailscale.com/a/example")) throw new AssertionError("login origin");
        System.out.println("PASS Android: approved origins, malformed hosts, private navigation, scoped downloads and filenames.");
    }
}
