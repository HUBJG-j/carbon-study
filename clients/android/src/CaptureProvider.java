package app.carbonmodellab.study;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.UUID;

/** Exposes exactly one unguessable app-cache image per explicit camera intent.
 *  No storage permission, file:// URL or third-party file manager required. */
public final class CaptureProvider extends ContentProvider {
    static Uri create(Context context) throws IOException {
        File dir = new File(context.getCacheDir(),"picked-photos");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create capture folder");
        String name = UUID.randomUUID().toString()+".jpg";
        File f = new File(dir,name);
        if (!f.createNewFile()) throw new IOException("Cannot create camera file");
        return new Uri.Builder().scheme("content").authority(context.getPackageName()+".capture").appendPath(name).build();
    }
    static File file(Context ctx, Uri uri) {
        if (uri == null || !("content".equals(uri.getScheme())) || !(ctx.getPackageName()+".capture").equals(uri.getAuthority())
            || uri.getPathSegments().size()!=1 || !uri.getLastPathSegment().matches("[a-f0-9-]{36}\\.jpg")) return null;
        return new File(new File(ctx.getCacheDir(),"picked-photos"),uri.getLastPathSegment());
    }
    static void clearOld(Context ctx) {
        File[] files = new File(ctx.getCacheDir(),"picked-photos").listFiles();
        if (files != null) for(File f:files)
            if (f.isFile() && f.getName().matches("[a-f0-9-]{36}\\.jpg") && f.lastModified()<System.currentTimeMillis()-86400000L) f.delete();
    }
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){return file(getContext(),uri)!=null?"image/jpeg":null;}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        File f=file(getContext(),uri);
        if (f==null || !f.isFile())throw new FileNotFoundException();
        if(!mode.equals("r")&&!mode.equals("w")&&!mode.equals("wt")&&!mode.equals("rw")&&!mode.equals("rwt"))
            throw new FileNotFoundException();
        return ParcelFileDescriptor.open(f,ParcelFileDescriptor.parseMode(mode));
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String sort){
        File f=file(getContext(),uri);
        if (f==null || !f.isFile())return null;
        String[] names=projection!=null?projection:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor cursor=new MatrixCursor(names);
        MatrixCursor.RowBuilder row=cursor.newRow();
        for(String col:names)row.add(OpenableColumns.DISPLAY_NAME.equals(col)?f.getName():OpenableColumns.SIZE.equals(col)?Long.valueOf(f.length()):null);
        return cursor;
    }
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
