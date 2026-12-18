package app.carbonmodellab.study;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;
import java.net.URI;

/** Personal client. No computer credentials, endpoint, native JavaScript bridge or remote debugging. */
public final class ClassroomActivity extends Activity {
    private static final int GREEN=0xff275d4d, INK=0xff233b30, MID=0xff596e60, PAPER=0xfffffefa, SOFT=0xffeef3e9;
    private static final String PREFS="cml-private-address";
    private final Handler handler=new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private LinearLayout panel;
    private WebView page;
    private TextView state;
    private EditText server;
    private ProgressBar loading;
    private View fullVideo;
    private WebChromeClient.CustomViewCallback videoCallback;
    private URI home;
    private DocumentPicker documents;
    private PrivateNetwork privateNetwork;
    private int connectingGeneration,privatePort;
    private String networkState="";
    private boolean failed,opening;
    private final Runnable timeout=()->{
        if(opening&&page!=null)offline("连接超时","请确认 Tailscale 已连接、电脑没有休眠，再试一次。");
    };
    @Override protected void onCreate(Bundle saved){
        super.onCreate(saved);
        privateNetwork=new PrivateNetwork(this);
        documents=new DocumentPicker(this);
        CaptureProvider.clearOld(this);
        root=new FrameLayout(this);
        root.setBackgroundColor(PAPER);
        setContentView(root);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets b=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(b.left,b.top,b.right,b.bottom);
                return insets;
            });
            root.requestApplyInsets();
        }
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
        URI stored=Endpoint.origin(getSharedPreferences(PREFS,MODE_PRIVATE).getString("home",null));
        URI suggestion=suggested(getIntent());
        if(suggestion!=null&&!suggestion.equals(stored))setup(suggestion.toString(),"请核对地址。只有下方地址与你电脑的「手机连接」完全一致时才继续。");
        else if(stored==null)setup("","首次通过 Tailscale 授权，之后应用会自动连接。无需关闭你正在使用的 VPN。");
        else connect(stored);
    }
    private URI suggested(Intent i){
        if(i==null||!Intent.ACTION_VIEW.equals(i.getAction()))return null;
        Uri u=i.getData();
        if(u==null||!u.isHierarchical()||!"cmlstudy".equals(u.getScheme())||!"connect".equals(u.getAuthority())
            ||u.toString().length()>900||u.getQueryParameters("server").size()!=1||u.getQueryParameterNames().size()!=1
            ||u.getFragment()!=null||(u.getPath()!=null&&!u.getPath().isEmpty()))return null;
        return Endpoint.origin(u.getQueryParameter("server"));
    }
    @Override protected void onNewIntent(Intent i){
        super.onNewIntent(i);
        URI suggestion=suggested(i);
        if(suggestion==null)return;
        if(suggestion.equals(home)&&page!=null&&!failed)return;
        if(page==null)setup(suggestion.toString(),"请对照电脑上的私人地址，确认后再连接。");
        else confirmSwitch(suggestion);
    }
    private int dp(int amount){return Math.round(amount*getResources().getDisplayMetrics().density);}
    private LinearLayout.LayoutParams row(int height){return new LinearLayout.LayoutParams(-1,height<0?height:dp(height));}
    private TextView text(String message,int size,int color,boolean bold){
        TextView t=new TextView(this);
        t.setText(message);t.setTextColor(color);t.setTextSize(size);t.setGravity(Gravity.CENTER_VERTICAL);
        t.setLineSpacing(dp(3),1f);
        if(bold)t.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        return t;
    }
    private GradientDrawable shape(int color,int radius,int border){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));
        if(border!=0)d.setStroke(dp(1),border);
        return d;
    }
    private Button button(String label,boolean solid,Runnable action){
        Button b=new Button(this);
        b.setText(label);b.setAllCaps(false);b.setTextSize(15);
        b.setTextColor(solid?Color.WHITE:GREEN);
        b.setBackground(shape(solid?GREEN:SOFT,14,0));
        b.setPadding(dp(8),0,dp(8),0);b.setMinWidth(0);b.setMinimumWidth(0);
        b.setOnClickListener(v->action.run());
        return b;
    }
    private void spacer(LinearLayout area,int height){area.addView(new View(this),row(height));}
    private void overlay(String title,String detail){
        if(panel!=null&&panel.getParent()!=null)root.removeView((View)panel.getParent());
        ScrollView container=new ScrollView(this);container.setFillViewport(true);container.setBackgroundColor(PAPER);
        container.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);panel.setGravity(Gravity.CENTER_VERTICAL);
        int side=Math.max(dp(26),(getResources().getDisplayMetrics().widthPixels-dp(460))/2);
        panel.setPadding(side,dp(28),side,dp(35));
        container.addView(panel,new ScrollView.LayoutParams(-1,-2));
        root.addView(container,new FrameLayout.LayoutParams(-1,-1));
        ImageView mark=new ImageView(this);mark.setImageResource(R.drawable.cml);
        mark.setContentDescription("CML");
        panel.addView(mark,new LinearLayout.LayoutParams(dp(60),dp(60)));
        spacer(panel,21);
        panel.addView(text("CML   /   碳基小模型训练台",14,GREEN,true),row(-2));
        spacer(panel,10);
        panel.addView(text(title,26,INK,true),row(-2));
        spacer(panel,9);
        panel.addView(text(detail,15,MID,false),row(-2));
        spacer(panel,24);
    }
    private void setup(String address,String note){
        ++connectingGeneration;privateNetwork.cancel();
        stopPage();privatePort=0;
        root.removeAllViews();panel=null;
        overlay("连接你的训练台",note);
        panel.addView(text("电脑端私人地址",14,INK,true),row(-2));
        spacer(panel,8);
        server=new EditText(this);server.setSingleLine(true);server.setTextSize(15);
        server.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        server.setHint("https://设备名.网络名.ts.net:8443");server.setHintTextColor(0xff87968e);server.setTextColor(INK);
        server.setContentDescription("电脑端私人地址");server.setText(address);
        server.setBackground(shape(Color.WHITE,12,0xffcdd9ce));server.setPadding(dp(14),0,dp(14),0);
        server.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_GO);
        server.setOnEditorActionListener((v,id,event)->{if(id==android.view.inputmethod.EditorInfo.IME_ACTION_GO){apply();return true;}return false;});
        panel.addView(server,row(53));
        spacer(panel,11);
        panel.addView(text("地址在电脑的「设置 → 手机连接」中。也可以在手机浏览器的安装页点“用安卓版打开”。",13,MID,false),row(-2));
        spacer(panel,22);
        panel.addView(button("连接训练台",true,this::apply),row(52));
        spacer(panel,10);
        panel.addView(button("粘贴地址",false,()->{
            ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
            ClipData data=cm.getPrimaryClip();
            if(data==null||data.getItemCount()==0||data.getItemAt(0).getText()==null){toast("没有可粘贴的地址。");return;}
            server.setText(data.getItemAt(0).getText().toString().trim());
            server.setSelection(server.length());
        }),row(48));
        spacer(panel,22);
        panel.addView(text("仅连接你确认的私人 HTTPS 地址。配对码在下一步输入，从不写入安装包。",12,MID,false),row(-2));
        URI previous=Endpoint.origin(getSharedPreferences(PREFS,MODE_PRIVATE).getString("home",null));
        if(previous!=null){spacer(panel,12);panel.addView(button("返回已保存的电脑",false,()->connect(previous)),row(46));}
    }
    private void apply(){
        URI validated=Endpoint.origin(server.getText().toString());
        if(validated==null){server.setError("请填入电脑显示的完整 ts.net 私人 HTTPS 地址。");return;}
        connect(validated);
    }
    private void toast(String s){Toast.makeText(this,s,Toast.LENGTH_SHORT).show();}
    private void confirmSwitch(URI u){
        new AlertDialog.Builder(this).setTitle("更换电脑？").setMessage("请先保存未提交的输入。更换后将离开当前课堂，新地址需要单独配对。")
            .setNegativeButton("取消",null).setPositiveButton("核对地址",(dialog,which)->setup(u==null?"":u.toString(),"请对照电脑上的私人地址。")).show();
    }
    private void confirmReload(){
        new AlertDialog.Builder(this).setTitle("重新连接电脑？")
            .setMessage("这会重新加载训练台。请先保存还在编辑的内容。")
            .setNegativeButton("取消",null).setPositiveButton("重新连接",(dialog,which)->connect(home)).show();
    }
    private void menu(){
        if(home==null)return;
        String[] items={"回到今日训练","重新连接","更换电脑","清除本机配对信息","退出本应用的私网","取消"};
        new AlertDialog.Builder(this).setTitle("碳基小模型训练台").setItems(items,(dlg,k)->{
            if(k==0&&page!=null)page.evaluateJavascript("window.dispatchEvent(new Event('cml:today',{cancelable:true}))",ok->{
                if("true".equals(ok)&&page!=null)page.loadUrl(home+"#today");
            });
            if(k==1)confirmReload();
            if(k==2)confirmSwitch(null);
            if(k==4)logoutNetwork();
            if(k==3)new AlertDialog.Builder(this).setTitle("清除本机配对信息？")
                .setMessage("将退出并清除本机连接信息。主库不受影响。请在电脑设置中撤销不再使用的设备。")
                .setNegativeButton("取消",null).setPositiveButton("清除",(dialog,which)->{
                    stopPage();
                    getSharedPreferences(PREFS,MODE_PRIVATE).edit().clear().apply();
                    WebStorage.getInstance().deleteAllData();
                    CookieManager.getInstance().removeAllCookies(done->{CookieManager.getInstance().flush();home=null;setup("","已清除本机登录信息。");});
                }).show();
        }).show();
    }
    private void stopPage(){
        handler.removeCallbacks(timeout);
        opening=false;
        if(fullVideo!=null)closeVideo();
        documents.cancel();
        WebView old=page;page=null;
        if(old!=null){
            old.stopLoading();old.setWebChromeClient(null);old.setWebViewClient(new WebViewClient());
            if(old.getParent()!=null)((ViewGroup)old.getParent()).removeView(old);
            old.destroy();
        }
    }
    private void logoutNetwork(){
        new AlertDialog.Builder(this).setTitle("退出本应用的私网？").setMessage("请先保存输入。将断开此安装的私网连接，不改变其他应用或电脑主库。")
          .setNegativeButton("取消",null).setPositiveButton("退出",(dialog,which)->{
             final URI previous=home;
             privateNetwork.logout((s,u,p,r)->{
               if(!"stopped".equals(s)){toast("未能确认退出，请联网后重试。");if(previous!=null)connect(previous);return;}
               getSharedPreferences(PREFS,MODE_PRIVATE).edit().clear().apply();
               setup(previous==null?"":previous.toString(),"已退出，重新连接时需要本人授权。");
             });
          }).show();
    }
    private void connect(URI origin){
        if(origin==null)return;
        final int seq=++connectingGeneration;
        stopPage();home=origin;failed=false;privatePort=0;
        root.removeAllViews();panel=null;networkState="";
        overlay("正在连接私人网络","只为训练台建立连接。不需要切换系统 VPN。");
        privateNetwork.connect(origin,(status,login,port,route)->{
            if(seq!=connectingGeneration||isDestroyed())return;
            if("ready".equals(status)&&port>0){
                final String label="  CML   ·   "+("direct".equals(route)?"点对点连接":"relay".equals(route)?"加密中转":"私人连接");
                if(port==privatePort){if(state!=null)state.setText(label);return;}
                privatePort=port;
                PrivateNetwork.bind(port,()->{
                    if(seq!=connectingGeneration||isDestroyed())return;
                    documents.proxy(port);
                    showPage(origin);
                },()->{if(seq==connectingGeneration)offline("请更新 Android System WebView","当前浏览器内核不支持独立私网连接。请更新系统 WebView 后重试。");});
                return;
            }
            if(page!=null){
                if(state!=null)state.setText("  CML   ·   私网重连中");
                if(!"authorize".equals(status)&&!"approval".equals(status))return;
            }
            String signature=status+login;
            if(signature.equals(networkState))return;
            networkState=signature;
            String desc="正在等待私网连接。电脑须开机并连接同一 Tailscale 网络。";
            if(status.equals("authorize"))desc="请在 Tailscale 官方页面授权本应用。完成后回到这里，原有 VPN 可保持开启。";
            if(status.equals("approval"))desc="请在 Tailscale 管理页批准这个新设备，再返回训练台。";
            if(status.equals("no-peer"))desc="已加入私网，尚未发现目标电脑。请确认设备地址和登录的网络。";
            if(status.equals("timeout")||status.equals("failed")||status.equals("storage"))desc="私人连接暂时不可用。请确认网络和本机存储空间，再重新连接。";
            overlay("训练台 · 私人连接",desc);
            if(status.equals("authorize")&&Endpoint.login(login)){
                panel.addView(button("登录 Tailscale",true,()->{
                    try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(login)).addCategory(Intent.CATEGORY_BROWSABLE));}
                    catch(ActivityNotFoundException ex){toast("未找到可用的系统浏览器。");}
                }),row(52));
                spacer(panel,10);
            }
            panel.addView(button("重新连接",false,()->connect(origin)),row(48));
            spacer(panel,10);
            panel.addView(button("核对电脑地址",false,()->setup(origin.toString(),"请输入电脑上显示的私人地址。")),row(48));
            if(!"authorize".equals(status)){spacer(panel,10);panel.addView(button("退出本应用的私网",false,this::logoutNetwork),row(46));}
        });
    }
    @SuppressLint("SetJavaScriptEnabled")
    private void showPage(URI origin){
        stopPage();home=origin;failed=false;opening=true;
        root.removeAllViews();panel=null;
        LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);
        root.addView(box,new FrameLayout.LayoutParams(-1,-1));
        LinearLayout bar=new LinearLayout(this);bar.setGravity(Gravity.CENTER_VERTICAL);bar.setPadding(dp(12),0,dp(4),0);
        box.addView(bar,row(39));
        ImageView mark=new ImageView(this);mark.setImageResource(R.drawable.cml);
        bar.addView(mark,new LinearLayout.LayoutParams(dp(23),dp(23)));
        state=text("  CML   ·   正在连接电脑",13,GREEN,true);state.setSingleLine(true);
        bar.addView(state,new LinearLayout.LayoutParams(0,-1,1));
        Button more=button("•••",false,this::menu);more.setContentDescription("连接与设备选项");
        more.setBackgroundColor(PAPER);bar.addView(more,new LinearLayout.LayoutParams(dp(54),-1));
        loading=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);loading.setMax(100);
        box.addView(loading,row(2));
        try{
            WebView.setWebContentsDebuggingEnabled(false);
            page=new WebView(this);
        }catch(Throwable err){
            offline("需要 Android System WebView","请更新系统 WebView 或 Chrome 后再打开。");
            return;
        }
        WebView current=page;
        box.addView(current,new LinearLayout.LayoutParams(-1,0,1));
        current.setBackgroundColor(PAPER);
        WebSettings settings=current.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setUserAgentString(settings.getUserAgentString()+" CMLAndroid/3.0.0");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(current,false);
        current.setDownloadListener((url,ua,disposition,mime,length)->documents.download(origin,url,disposition,mime));
        current.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                Uri target=req.getUrl();
                if(Endpoint.same(origin,target.toString()))return false;
                if(req.isForMainFrame()&&req.hasGesture()&&("https".equals(target.getScheme())||"http".equals(target.getScheme()))&&target.getHost()!=null)
                    outside(target);
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                String address=req.getUrl().toString();
                if(Endpoint.same(origin,address)||address.startsWith("blob:"+origin)||address.startsWith("data:")||address.equals("about:blank")||address.equals("about:srcdoc"))return null;
                return new WebResourceResponse("text/plain","utf-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedSslError(WebView v,SslErrorHandler result,SslError error){
                result.cancel();
                if(v==page)offline("无法验证电脑的证书","为保护课程内容，未继续访问。请检查地址、系统时间与 Tailscale 连接。");
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(v==page&&req.isForMainFrame()&&!failed)offline("暂时连不上电脑","请检查电脑是否开机、训练台后台是否运行，以及两台设备的 Tailscale 连接。");
            }
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest req,WebResourceResponse response){
                if(v==page&&req.isForMainFrame())offline("训练台暂时不可用","电脑返回 HTTP "+response.getStatusCode()+"。请核对私人入口后重试。");
            }
            @Override public void onPageFinished(WebView v,String url){
                if(v!=page||failed||!Endpoint.same(origin,url))return;
                v.evaluateJavascript("!!document.querySelector('link[rel=manifest]') && !!document.querySelector('#root')",ok->{
                    if(v!=page||failed)return;
                    if(!"true".equals(ok)){
                        // Local offline fallback and unsupported engines must not look like a logged-in classroom.
                        if(opening)offline("没有打开训练台","请核对已保存的电脑地址和连接状态。");
                        return;
                    }
                    opening=false;handler.removeCallbacks(timeout);
                    getSharedPreferences(PREFS,MODE_PRIVATE).edit().putString("home",origin.toString()).apply();
                    state.setText("  CML   ·   私人连接");
                    loading.setVisibility(View.GONE);
                    CookieManager.getInstance().flush();
                });
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                if(v==page){stopPage();offline("阅读窗口已关闭","可重新连接电脑，继续已保存的学习。");}
                return true;
            }
        });
        current.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView w,int amount){if(w==page)loading.setProgress(amount);}
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> result,FileChooserParams params){
                if(w!=page||!Endpoint.same(origin,w.getUrl()))return false;
                documents.choose(result,params);return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            @Override public void onShowCustomView(View view,CustomViewCallback callback){
                if(fullVideo!=null){callback.onCustomViewHidden();return;}
                fullVideo=view;videoCallback=callback;
                root.addView(view,new FrameLayout.LayoutParams(-1,-1));
            }
            @Override public void onHideCustomView(){closeVideo();}
        });
        handler.postDelayed(timeout,30000);
        current.loadUrl(origin.toString());
    }
    private void closeVideo(){
        if(fullVideo==null)return;
        root.removeView(fullVideo);fullVideo=null;
        WebChromeClient.CustomViewCallback callback=videoCallback;videoCallback=null;
        if(callback!=null)callback.onCustomViewHidden();
    }
    private void outside(Uri url){
        if(url.getUserInfo()!=null)return;
        new AlertDialog.Builder(this).setTitle("在系统浏览器中打开？").setMessage(url.getHost())
            .setNegativeButton("取消",null).setPositiveButton("打开",(d,w)->{
                try{startActivity(new Intent(Intent.ACTION_VIEW,url).addCategory(Intent.CATEGORY_BROWSABLE));}
                catch(ActivityNotFoundException e){toast("没有可用的系统浏览器。");}
            }).show();
    }
    private void offline(String title,String detail){
        handler.removeCallbacks(timeout);failed=true;opening=false;
        if(page!=null)page.stopLoading();
        overlay(title,detail);
        if(home!=null)panel.addView(text(home.toString(),13,MID,false),row(-2));
        spacer(panel,20);
        panel.addView(button("重新连接",true,()->connect(home)),row(50));
        spacer(panel,10);
        panel.addView(button("修改电脑地址",false,()->setup(home.toString(),"请输入电脑上显示的 Tailscale 私人地址。")),row(46));
    }
    private void back(){
        if(fullVideo!=null){closeVideo();return;}
        if(failed||page==null||!Endpoint.same(home,page.getUrl())){moveTaskToBack(true);return;}
        final WebView v=page;
        v.evaluateJavascript("window.dispatchEvent(new Event('cml:back',{cancelable:true}))",result->{
            if(page!=v||"false".equals(result))return;
            if(v.canGoBack())v.goBack();else moveTaskToBack(true);
        });
    }
    @Override public void onBackPressed(){back();}
    @Override protected void onActivityResult(int req,int result,Intent data){
        super.onActivityResult(req,result,data);
        documents.result(req,result,data);
    }
    @Override protected void onPause(){privateNetwork.pause();if(page!=null){page.onPause();CookieManager.getInstance().flush();}super.onPause();}
    @Override protected void onResume(){super.onResume();privateNetwork.resume();if(page!=null)page.onResume();}
    @Override protected void onDestroy(){++connectingGeneration;privateNetwork.destroy();stopPage();super.onDestroy();}
}
