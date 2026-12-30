package de.niknight1403.speziell;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.OpenableColumns;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.EnumSet;

public final class MainActivity extends Activity {
    private static final int PAPER=Color.rgb(246,243,238), GREEN=Color.rgb(31,58,52), RUST=Color.rgb(169,78,38);
    private static final int FILE=101, LOCATION=102;
    private WebView web;
    private ProgressBar progress;
    private LinearLayout failure;
    private String lastPage=OriginPolicy.ORIGIN+"/";
    private ValueCallback<Uri[]> picker;
    private EnumSet<FileSelectionPolicy.Kind> pickerKinds;
    private GeolocationPermissions.Callback geo;
    private String geoOrigin;
    private boolean failed;

    private int dp(int value) { return Math.round(value*getResources().getDisplayMetrics().density); }
    private Button button(String text, View.OnClickListener action) {
        Button b=new Button(this); b.setText(text); b.setAllCaps(false); b.setTextColor(Color.WHITE);
        b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(RUST)); b.setOnClickListener(action);
        b.setMinHeight(dp(48)); return b;
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root=new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(GREEN);
        root.setOnApplyWindowInsetsListener((v,insets)-> {
            if(Build.VERSION.SDK_INT>=30) { android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime()); v.setPadding(bars.left,bars.top,bars.right,bars.bottom); }
            else v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        TextView title=new TextView(this); title.setText("Speziell"); title.setTextColor(Color.WHITE); title.setTextSize(24); title.setGravity(Gravity.CENTER_VERTICAL); title.setPadding(dp(16),dp(10),dp(16),dp(4)); root.addView(title);
        String installedVersion;
        try { installedVersion=getPackageManager().getPackageInfo(getPackageName(),0).versionName; }
        catch(PackageManager.NameNotFoundException e) { installedVersion="Version unbekannt"; }
        TextView beta=new TextView(this); beta.setText("Interner Test · "+installedVersion); beta.setTextColor(Color.WHITE); beta.setTextSize(13); beta.setPadding(dp(16),0,dp(16),dp(5)); root.addView(beta);
        LinearLayout nav=new LinearLayout(this); nav.setOrientation(LinearLayout.HORIZONTAL); nav.setPadding(dp(8),0,dp(8),dp(6));
        nav.addView(button("Anfragen",v->navigate(OriginPolicy.ORIGIN+"/")),new LinearLayout.LayoutParams(0,-2,1));
        nav.addView(button("Studio",v->navigate(OriginPolicy.ORIGIN+"/studio")),new LinearLayout.LayoutParams(0,-2,1));
        nav.addView(button("Neu laden",v->navigate(lastPage)),new LinearLayout.LayoutParams(0,-2,1)); root.addView(nav);
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal); root.addView(progress,new LinearLayout.LayoutParams(-1,dp(4)));
        FrameLayout body=new FrameLayout(this); body.setBackgroundColor(PAPER); root.addView(body,new LinearLayout.LayoutParams(-1,0,1));
        web=new WebView(this); web.setBackgroundColor(PAPER); body.addView(web,new FrameLayout.LayoutParams(-1,-1));
        failure=new LinearLayout(this); failure.setOrientation(LinearLayout.VERTICAL); failure.setGravity(Gravity.CENTER); failure.setPadding(dp(24),dp(18),dp(24),dp(18)); failure.setBackgroundColor(PAPER);
        TextView warning=new TextView(this); warning.setText("Verbindung nicht verfügbar\nSpeziell benötigt eine sichere Internetverbindung. Bitte versuche es erneut."); warning.setTextColor(GREEN); warning.setTextSize(19); warning.setGravity(Gravity.CENTER); failure.addView(warning,new LinearLayout.LayoutParams(-1,-2));
        failure.addView(button("Erneut versuchen",v->navigate(lastPage))); failure.setVisibility(View.GONE); body.addView(failure,new FrameLayout.LayoutParams(-1,-1));
        setContentView(root); root.requestApplyInsets();
        configureWeb();
        if(state==null || web.restoreState(state)==null) navigate(lastPage); else if(OriginPolicy.allowed(web.getUrl())) lastPage=web.getUrl(); else navigate(lastPage);
    }
    private void configureWeb() {
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings s=web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setAllowFileAccessFromFileURLs(false); s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW); s.setSupportMultipleWindows(false); s.setJavaScriptCanOpenWindowsAutomatically(false); s.setSafeBrowsingEnabled(true);
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req) { if(OriginPolicy.allowed(req.getUrl().toString())) return false; if(req.isForMainFrame()) Toast.makeText(MainActivity.this,"Externer Link wurde blockiert.",Toast.LENGTH_SHORT).show(); return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req) {
                String value=req.getUrl().toString(); String scheme=req.getUrl().getScheme();
                if(OriginPolicy.allowed(value)||"blob".equals(scheme)||"data".equals(scheme))return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView w,String url,android.graphics.Bitmap icon) { if(OriginPolicy.allowed(url)){lastPage=url;failed=false;failure.setVisibility(View.GONE);web.setVisibility(View.VISIBLE);progress.setVisibility(View.VISIBLE);} else {android.util.Log.w("SpeziellWeb","Rejected main-frame origin");w.stopLoading();showFailure();} }
            @Override public void onPageFinished(WebView w,String url) { progress.setVisibility(View.GONE); }
            @Override public void onReceivedError(WebView w,WebResourceRequest req,WebResourceError error) { if(req.isForMainFrame()){android.util.Log.w("SpeziellWeb","Main-frame WebView error code: "+error.getErrorCode());showFailure();} }
            @Override public void onReceivedHttpError(WebView w,WebResourceRequest req,WebResourceResponse error) { if(req.isForMainFrame()){android.util.Log.w("SpeziellWeb","Main-frame HTTP status: "+error.getStatusCode());showFailure();} }
            @Override public void onReceivedSslError(WebView w,SslErrorHandler handler,SslError error) {handler.cancel();android.util.Log.w("SpeziellWeb","TLS error code: "+error.getPrimaryError());showFailure();}
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView w,int value){progress.setProgress(value);if(value==100)progress.setVisibility(View.GONE);}
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            @Override public void onGeolocationPermissionsShowPrompt(String origin,GeolocationPermissions.Callback cb){
                if(!OriginPolicy.allowed(origin)||!OriginPolicy.allowed(web.getUrl())){cb.invoke(origin,false,false);return;}
                cancelGeo();geo=cb;geoOrigin=origin;
                new AlertDialog.Builder(MainActivity.this).setTitle("Standort verwenden?").setMessage("Speziell nutzt deinen Standort für die aktuelle Suche nach Betrieben oder Unikaten. Für Unikate werden gerundete Koordinaten übertragen. Du kannst auch einen ungefähren Standort zulassen.")
                    .setPositiveButton("Zulassen",(d,b)->{if(hasLocation())finishGeo(true);else requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},LOCATION);})
                    .setNegativeButton("Ablehnen",(d,b)->finishGeo(false)).setOnCancelListener(d->finishGeo(false)).show();
            }
            @Override public void onGeolocationPermissionsHidePrompt(){cancelGeo();}
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams params){
                if(!OriginPolicy.allowed(w.getUrl())){cb.onReceiveValue(null);return true;}
                cancelPicker();
                EnumSet<FileSelectionPolicy.Kind> allowed=FileSelectionPolicy.accepted(params==null?null:params.getAcceptTypes());
                if(allowed.isEmpty()){cb.onReceiveValue(null);return true;}
                picker=cb;pickerKinds=allowed;
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);
                String[] types=FileSelectionPolicy.mimeTypes(allowed);
                intent.setType(types.length==1?types[0]:"*/*");
                if(types.length>1)intent.putExtra(Intent.EXTRA_MIME_TYPES,types);
                try{startActivityForResult(intent,FILE);}catch(android.content.ActivityNotFoundException e){cancelPicker();Toast.makeText(MainActivity.this,"Keine Dateiauswahl verfügbar.",Toast.LENGTH_SHORT).show();} return true;
            }
        });
    }
    private void navigate(String url){if(!OriginPolicy.allowed(url))return;lastPage=url;failed=false;failure.setVisibility(View.GONE);web.setVisibility(View.VISIBLE);progress.setVisibility(View.VISIBLE);web.loadUrl(url);}
    private void showFailure(){failed=true;progress.setVisibility(View.GONE);failure.setVisibility(View.VISIBLE);web.setVisibility(View.INVISIBLE);}
    private boolean hasLocation(){return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED;}
    private void finishGeo(boolean allow){if(geo!=null){geo.invoke(geoOrigin,allow&&OriginPolicy.allowed(web.getUrl()),false);geo=null;geoOrigin=null;}}
    private void cancelGeo(){finishGeo(false);}
    private void cancelPicker(){if(picker!=null){picker.onReceiveValue(null);picker=null;}pickerKinds=null;}
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){super.onRequestPermissionsResult(code,permissions,results);if(code==LOCATION)finishGeo(hasLocation());}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request==FILE&&picker!=null){
        Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
        String mime=null,name=null;
        if(uri!=null&&"content".equals(uri.getScheme())&&OriginPolicy.allowed(web.getUrl())){
            try{
                mime=getContentResolver().getType(uri);
                if(pickerKinds!=null&&(pickerKinds.contains(FileSelectionPolicy.Kind.JSON)||pickerKinds.contains(FileSelectionPolicy.Kind.MP4))){
                    try(Cursor cursor=getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
                        if(cursor!=null&&cursor.moveToFirst())name=cursor.getString(0);
                    }
                }
            }catch(RuntimeException ignored){}
            picker.onReceiveValue(FileSelectionPolicy.allowedResult(pickerKinds,mime,name)?new Uri[]{uri}:null);
        }else picker.onReceiveValue(null);
        picker=null;pickerKinds=null;
    }}
    @Override public void onBackPressed(){if(failed){navigate(OriginPolicy.ORIGIN+"/");}else if(web.canGoBack()){web.goBack();}else super.onBackPressed();}
    @Override protected void onSaveInstanceState(Bundle out){super.onSaveInstanceState(out);web.saveState(out);}
    @Override protected void onDestroy(){cancelPicker();cancelGeo();web.stopLoading();web.destroy();super.onDestroy();}
}
