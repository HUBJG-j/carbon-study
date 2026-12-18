package app.carbonmodellab.study;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.widget.Toast;
import java.io.*;
import java.net.URI;
import java.net.URL;
import java.util.LinkedHashSet;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;

/** Handles only the file explicitly chosen in the system picker. Cookies never go to DownloadManager. */
final class DocumentPicker {
    private static final int CHOOSE=72,PHOTO=73,SAVE=74;
    private final Activity activity;
    private ValueCallback<Uri[]> pending;
    private Uri photo;
    private String saving,auth;
    private URI origin;
    private int proxyPort;
    void proxy(int port){proxyPort=port;}
    DocumentPicker(Activity a){activity=a;}
    private void toast(String s){Toast.makeText(activity,s,Toast.LENGTH_LONG).show();}

    void choose(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        cancel();
        pending=callback;
        String[] types=params.getAcceptTypes();
        boolean images=types!=null&&types.length>0&&types[0]!=null&&types[0].startsWith("image/");
        if(params.isCaptureEnabled()&&images){
            try{
                photo=CaptureProvider.create(activity);
                Intent camera=new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                camera.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                camera.putExtra(MediaStore.EXTRA_OUTPUT,photo);
                camera.setClipData(ClipData.newRawUri("CML",photo));
                activity.startActivityForResult(camera,PHOTO);
                return;
            }catch(Exception ignored){
                clearPhoto();
                toast("未能打开相机，请从相册选择图片。");
            }
        }
        try{
            Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType(images?"image/*":"*/*");
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
            pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivityForResult(pick,CHOOSE);
        }catch(Exception e){
            cancel();
            toast("未能打开系统文件选择器。");
        }
    }
    private void clearPhoto(){
        if(photo==null)return;
        activity.revokeUriPermission(photo,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        File file=CaptureProvider.file(activity,photo);
        if(file!=null&&file.length()==0)file.delete();
        photo=null;
    }
    void cancel(){
        if(pending!=null){pending.onReceiveValue(null);pending=null;}
        clearPhoto();
        saving=null;auth=null;origin=null;
    }
    private void include(LinkedHashSet<Uri> items,Uri uri){
        if(uri==null||!"content".equals(uri.getScheme())||!uri.isHierarchical()||uri.getAuthority()==null||items.size()>=32)return;
        if(uri.getAuthority().equals(activity.getPackageName()+".capture"))return;
        if(activity.checkUriPermission(uri,android.os.Process.myPid(),android.os.Process.myUid(),Intent.FLAG_GRANT_READ_URI_PERMISSION)
            !=android.content.pm.PackageManager.PERMISSION_GRANTED)return;
        items.add(uri);
    }
    void result(int code,int result,Intent data){
        if(code==SAVE){
            final Uri output=data==null?null:data.getData();
            if(result==Activity.RESULT_OK&&saving!=null&&output!=null&&"content".equals(output.getScheme())
                    &&!(activity.getPackageName()+".capture").equals(output.getAuthority())) {
                final String item=saving, cookie=auth;
                final URI host=origin;
                final int port=proxyPort;
                final Context context=activity.getApplicationContext();
                new Thread(()->{
                    boolean ok=save(context,output,host,item,cookie,port);
                    activity.runOnUiThread(()->toast(ok?"已保存到所选位置。":"下载中断，文件可能不完整。请核对连接和配对状态。"));
                },"CML-file-save").start();
            }
            saving=null;auth=null;origin=null;return;
        }
        if((code!=PHOTO&&code!=CHOOSE)||pending==null)return;
        LinkedHashSet<Uri> items=new LinkedHashSet<>();
        if(result==Activity.RESULT_OK){
            if(code==PHOTO){
                File f=CaptureProvider.file(activity,photo);
                if(f!=null&&f.length()>0)items.add(photo);
            }else if(data!=null){
                include(items,data.getData());
                if(data.getClipData()!=null)for(int i=0;i<data.getClipData().getItemCount()&&i<32;i++)
                    include(items,data.getClipData().getItemAt(i).getUri());
            }
        }
        clearPhoto();
        ValueCallback<Uri[]> callback=pending;pending=null;
        callback.onReceiveValue(items.isEmpty()?null:items.toArray(new Uri[0]));
    }
    void download(URI home,String url,String disposition,String mime){
        if(saving!=null||pending!=null){toast("请先完成当前文件操作。");return;}
        if(!Endpoint.download(home,url)){toast("仅支持下载当前课程库的资料或导出文件。");return;}
        String cookie=CookieManager.getInstance().getCookie(home.toString());
        if(cookie==null||!cookie.contains("cml_sid=")){toast("请先连接并配对训练台。");return;}
        saving=url;auth=cookie;origin=home;
        try{
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mime!=null&&mime.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+")?mime:"application/octet-stream");
            String filename=URLUtil.guessFileName(url,disposition,mime);
            if(disposition!=null){
                String token="filename*=utf-8''";
                int pos=disposition.toLowerCase(Locale.ROOT).indexOf(token);
                if(pos>=0)filename=Uri.decode(disposition.substring(pos+token.length()).split(";")[0]);
            }
            intent.putExtra(Intent.EXTRA_TITLE,Endpoint.filename(filename));
            activity.startActivityForResult(intent,SAVE);
        }catch(Exception e){cancel();toast("找不到可保存文件的位置。");}
    }
    private static boolean save(Context ctx,Uri out,URI host,String url,String cookie,int port){
        if(!Endpoint.download(host,url)||cookie==null)return false;
        HttpsURLConnection c=null;
        try{
            if(port<1||port>65535)return false;
            java.net.Proxy proxy=new java.net.Proxy(java.net.Proxy.Type.HTTP,new java.net.InetSocketAddress("127.0.0.1",port));
            c=(HttpsURLConnection)new URL(url).openConnection(proxy);
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setConnectTimeout(18000);c.setReadTimeout(90000);
            c.setRequestProperty("Cookie",cookie);
            c.setRequestProperty("Accept-Encoding","identity");
            if(c.getResponseCode()!=200)return false;
            long expected=c.getContentLengthLong(),copied=0;
            try(InputStream src=c.getInputStream();OutputStream dest=ctx.getContentResolver().openOutputStream(out,"wt")){
                if(dest==null)return false;
                byte[] block=new byte[65536];
                int n;
                while((n=src.read(block))!=-1){dest.write(block,0,n);copied+=n;}
            }
            return expected<0||expected==copied;
        }catch(Exception ignored){return false;}
        finally{if(c!=null)c.disconnect();}
    }
}
