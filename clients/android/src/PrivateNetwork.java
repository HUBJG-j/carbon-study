package app.carbonmodellab.study;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;
import java.io.File;
import java.net.URI;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** User-space tailnet connection. No VpnService, per-app exclusions or device route changes. */
final class PrivateNetwork {
    interface Observer { void state(String status,String login,int port,String path); }
    private static native String request(String action,String dir,String authority);
    private static final ExecutorService serial=Executors.newSingleThreadExecutor(r->new Thread(r,"CML-private-network"));
    private static boolean loaded;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final String directory;
    private final ConnectivityManager manager;
    private final ConnectivityManager.NetworkCallback callback=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network n){ui.post(()->wake());}
    };
    private int generation,tries;
    private Observer observer;
    private String target="";
    private boolean ready,running,foreground=true;
    private long lastWake;
    private final Runnable check=()->run("check");
    PrivateNetwork(Context context){
        directory=new File(context.getNoBackupFilesDir(),"private-network").getAbsolutePath();
        manager=(ConnectivityManager)context.getSystemService(Context.CONNECTIVITY_SERVICE);
        try{manager.registerDefaultNetworkCallback(callback);}catch(RuntimeException ignored){}
    }
    void connect(URI host, Observer listener){
        cancel();
        target=host.getHost()+":"+(host.getPort()>0?host.getPort():443);
        observer=listener;
        run("start");
    }
    void cancel(){
        generation++; observer=null; tries=0; ready=false; running=false;
        ui.removeCallbacks(check);
    }
    void pause(){foreground=false;ui.removeCallbacks(check);}
    void resume(){foreground=true;wake();}
    void wake(){
        if(observer==null||!foreground||running)return;
        ui.removeCallbacks(check);
        long time=SystemClock.elapsedRealtime();
        if(ready&&time-lastWake>4000){lastWake=time;run("wake");}else run("check");
    }
    void logout(Observer listener){
        cancel();observer=listener;run("logout");
    }
    void destroy(){
        cancel();
        try{manager.unregisterNetworkCallback(callback);}catch(RuntimeException ignored){}
        serial.execute(()->{if(loaded)request("stop",directory,"");});
    }
    private void run(final String action){
        if(running||observer==null)return;
        running=true;
        final int seq=generation;
        final String address=target;
        serial.execute(()->{
            JSONObject data;
            try{
                if(!loaded){System.loadLibrary("cmlnet");loaded=true;}
                data=new JSONObject(request(action,directory,address));
            }catch(Exception|LinkageError e){data=new JSONObject();}
            final JSONObject state=data;
            ui.post(()->{
                if(seq!=generation||observer==null)return;
                running=false;
                String status=state.optString("state","failed");
                if("logout".equals(action)){
                    Observer targetObserver=observer;cancel();
                    targetObserver.state(status,"",0,"");return;
                }
                ready="ready".equals(status);
                if(ready)tries=0;
                else if(++tries>80&&!status.equals("authorize")&&!status.equals("approval"))status="timeout";
                observer.state(status,state.optString("login",""),state.optInt("port",0),state.optString("path",""));
                if(seq==generation&&foreground&&observer!=null&&!status.equals("timeout")&&!status.equals("failed")&&!status.equals("storage"))
                    ui.postDelayed(check,ready?15000:1800);
            });
        });
    }
    static void bind(int port,Runnable connected,Runnable failed){
        try {
            if(port<1||port>65535||!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)){failed.run();return;}
            ProxyConfig config=new ProxyConfig.Builder().addProxyRule("http://127.0.0.1:"+port).build();
            Handler ui=new Handler(Looper.getMainLooper());
            ProxyController.getInstance().setProxyOverride(config,r->ui.post(r),connected);
        }catch(RuntimeException|LinkageError ex){failed.run();}
    }
}
