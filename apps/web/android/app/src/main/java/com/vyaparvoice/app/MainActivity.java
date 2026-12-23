package com.vyaparvoice.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new AndroidPrintBridge(), "AndroidPrint");
        }
    }

    private class AndroidPrintBridge {
        @JavascriptInterface
        public void printPage(final String jobName) {
            runOnUiThread(() -> {
                if (getBridge() == null || getBridge().getWebView() == null) {
                    return;
                }
                WebView webView = getBridge().getWebView();
                PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    return;
                }
                String safeName = (jobName != null && !jobName.isEmpty()) ? jobName : "VyaparVoice Bill";
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(safeName);
                printManager.print(safeName, adapter, new PrintAttributes.Builder().build());
            });
        }

        @JavascriptInterface
        public String saveBillImage(final String base64DataUrl, final String filename) {
            if (base64DataUrl == null || base64DataUrl.isEmpty()) {
                return "ERROR";
            }
            String safeName = (filename != null && !filename.isEmpty()) ? filename : "VyaparVoice_Bill.png";
            String base64Part = base64DataUrl.contains(",")
                    ? base64DataUrl.substring(base64DataUrl.indexOf(',') + 1)
                    : base64DataUrl;
            byte[] imageBytes;
            try {
                imageBytes = Base64.decode(base64Part, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                return "ERROR";
            }

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    String relativePath = Environment.DIRECTORY_DOCUMENTS + "/VyaparVoice/Bills/";
                    ContentResolver resolver = getContentResolver();
                    Uri collection = MediaStore.Files.getContentUri("external");

                    // Duplicate check inside VyaparVoice/Bills folder
                    String selection = MediaStore.MediaColumns.DISPLAY_NAME + "=? AND "
                            + MediaStore.MediaColumns.RELATIVE_PATH + "=?";
                    String[] selectionArgs = new String[]{safeName, relativePath};
                    try (Cursor cursor = resolver.query(collection,
                            new String[]{MediaStore.MediaColumns._ID},
                            selection, selectionArgs, null)) {
                        if (cursor != null && cursor.moveToFirst()) {
                            runOnUiThread(() -> Toast.makeText(
                                    MainActivity.this,
                                    "Bill is already saved in Documents/VyaparVoice/Bills",
                                    Toast.LENGTH_SHORT
                            ).show());
                            return "EXISTS";
                        }
                    }

                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, "image/png");
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath);

                    Uri uri = resolver.insert(collection, values);
                    if (uri == null) {
                        return "ERROR";
                    }
                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out == null) {
                            return "ERROR";
                        }
                        out.write(imageBytes);
                        out.flush();
                    }
                } else {
                    File billsDir = new File(
                            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
                            "VyaparVoice/Bills"
                    );
                    if (!billsDir.exists() && !billsDir.mkdirs()) {
                        return "ERROR";
                    }
                    File outFile = new File(billsDir, safeName);
                    if (outFile.exists()) {
                        runOnUiThread(() -> Toast.makeText(
                                MainActivity.this,
                                "Bill is already saved in Documents/VyaparVoice/Bills",
                                Toast.LENGTH_SHORT
                        ).show());
                        return "EXISTS";
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(imageBytes);
                        fos.flush();
                    }
                }

                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "Saved to Documents/VyaparVoice/Bills/" + safeName,
                        Toast.LENGTH_SHORT
                ).show());
                return "SAVED";
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "Failed to save bill: " + e.getMessage(),
                        Toast.LENGTH_SHORT
                ).show());
                return "ERROR";
            }
        }
    }
}
