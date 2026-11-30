package cn.localstudio.gptimage2;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 101;
    private static final int STORAGE_PERMISSION_REQUEST = 102;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.parseColor("#f4f0e8"));
            getWindow().setNavigationBarColor(Color.parseColor("#f4f0e8"));
        }
        setupWebView();
    }

    private void setupWebView() {
        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN) {
            settings.setAllowFileAccessFromFileURLs(true);
            settings.setAllowUniversalAccessFromFileURLs(true);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                Intent intent = params.createIntent();
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                } catch (Exception error) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });
        webView.addJavascriptInterface(new ImageBridge(), "AndroidImageBridge");
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_CHOOSER_REQUEST || filePathCallback == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                results = new Uri[count];
                for (int index = 0; index < count; index++) {
                    results[index] = data.getClipData().getItemAt(index).getUri();
                }
            } else if (data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
        }
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        executor.shutdownNow();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    public class ImageBridge {
        @JavascriptInterface
        public void generate(String callbackId, String payloadJson) {
            executor.execute(() -> {
                JSONObject result;
                try {
                    JSONObject payload = new JSONObject(payloadJson);
                    result = generateImages(payload);
                } catch (Exception error) {
                    result = new JSONObject();
                    try {
                        result.put("ok", false);
                        result.put("message", error.getMessage() == null ? "生成失败" : error.getMessage());
                    } catch (JSONException ignored) {
                    }
                }
                postBridgeResult(callbackId, result);
            });
        }

        @JavascriptInterface
        public void listModels(String callbackId, String payloadJson) {
            executor.execute(() -> {
                JSONObject result;
                try {
                    JSONObject payload = new JSONObject(payloadJson);
                    result = MainActivity.this.listModels(payload);
                } catch (Exception error) {
                    result = new JSONObject();
                    try {
                        result.put("ok", false);
                        result.put("message", error.getMessage() == null ? "模型检测失败" : error.getMessage());
                    } catch (JSONException ignored) {
                    }
                }
                postBridgeResult(callbackId, result);
            });
        }

        @JavascriptInterface
        public void saveImage(String filename, String imageUrl) {
            executor.execute(() -> {
                try {
                    byte[] imageBytes = decodeImageUrl(imageUrl);
                    saveToDownloads(filename, imageBytes);
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "图片已保存", Toast.LENGTH_SHORT).show());
                } catch (Exception error) {
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "保存失败：" + error.getMessage(), Toast.LENGTH_LONG).show());
                }
            });
        }
    }

    private JSONObject generateImages(JSONObject payload) throws Exception {
        String mode = payload.optString("mode", "text");
        String baseUrl = cleanBaseUrl(payload.optString("baseUrl", "https://api.openai.com/v1"));
        String apiKey = payload.optString("apiKey", "");
        if (apiKey.trim().isEmpty()) throw new IOException("请先填写 API 密钥");

        JSONArray images;
        if ("image".equals(mode)) {
            images = requestImageEdits(payload, baseUrl, apiKey);
        } else {
            images = requestGenerations(payload, baseUrl, apiKey);
        }
        JSONObject result = new JSONObject();
        result.put("ok", true);
        result.put("images", images);
        return result;
    }

    private JSONObject listModels(JSONObject payload) throws Exception {
        String baseUrl = cleanBaseUrl(payload.optString("baseUrl", "https://api.openai.com/v1"));
        String apiKey = payload.optString("apiKey", "");
        if (apiKey.trim().isEmpty()) throw new IOException("请先填写 API 密钥");
        HttpResponse response = getModels(baseUrl + "/models", apiKey);
        JSONObject upstream = parseApiResponse(response);
        JSONArray data = upstream.optJSONArray("data");
        JSONArray models = new JSONArray();
        if (data != null) {
            for (int index = 0; index < data.length(); index++) {
                JSONObject item = data.optJSONObject(index);
                if (item != null && !item.optString("id", "").isEmpty()) models.put(item.optString("id"));
            }
        }
        JSONObject result = new JSONObject();
        result.put("ok", true);
        result.put("models", models);
        return result;
    }

    private JSONArray requestGenerations(JSONObject payload, String baseUrl, String apiKey) throws Exception {
        JSONObject request = new JSONObject();
        request.put("model", payload.optString("model", "gpt-image-2.5-sunburst"));
        request.put("prompt", payload.optString("prompt", ""));
        request.put("size", payload.optString("size", "1024x1024"));
        request.put("n", payload.optInt("n", 1));
        request.put("quality", payload.optString("quality", "high"));
        request.put("output_format", payload.optString("outputFormat", "png"));

        HttpResponse response = postJson(baseUrl + "/images/generations", apiKey, request.toString());
        return extractImages(parseApiResponse(response), payload.optString("outputFormat", "png"));
    }

    private JSONArray requestImageEdits(JSONObject payload, String baseUrl, String apiKey) throws Exception {
        String size = payload.optString("size", "1024x1024");
        JSONObject request = new JSONObject();
        request.put("model", payload.optString("model", "gpt-image-2.5-sunburst"));
        request.put("prompt", imageEditPrompt(payload.optString("prompt", ""), size));
        request.put("size", isLargeEditSize(size) ? "auto" : size);
        request.put("n", payload.optInt("n", 1));

        JSONArray references = payload.optJSONArray("images");
        if (references == null || references.length() == 0) throw new IOException("图生图需要至少一张参考图");

        String boundary = "----GPTImage2Mobile" + UUID.randomUUID();
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        for (int index = 0; index < request.names().length(); index++) {
            String key = request.names().getString(index);
            writeFormField(body, boundary, key, request.getString(key));
        }
        for (int index = 0; index < references.length(); index++) {
            JSONObject image = references.getJSONObject(index);
            byte[] bytes = Base64.decode(image.optString("data", ""), Base64.DEFAULT);
            String name = image.optString("name", "reference.jpg");
            String type = image.optString("type", "application/octet-stream");
            writeFileField(body, boundary, "image", name, type, bytes);
        }
        body.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

        HttpResponse response = postMultipart(baseUrl + "/images/edits", apiKey, boundary, body.toByteArray());
        return extractImages(parseApiResponse(response), payload.optString("outputFormat", "png"));
    }

    private HttpResponse postJson(String url, String apiKey, String body) throws IOException {
        HttpURLConnection connection = openConnection(url);
        connection.setRequestMethod("POST");
        connection.setRequestProperty("Authorization", "Bearer " + apiKey);
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        return writeAndRead(connection, body.getBytes(StandardCharsets.UTF_8));
    }

    private HttpResponse postMultipart(String url, String apiKey, String boundary, byte[] body) throws IOException {
        HttpURLConnection connection = openConnection(url);
        connection.setRequestMethod("POST");
        connection.setRequestProperty("Authorization", "Bearer " + apiKey);
        connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        return writeAndRead(connection, body);
    }

    private HttpResponse getModels(String url, String apiKey) throws IOException {
        HttpURLConnection connection = openConnection(url);
        connection.setRequestMethod("GET");
        connection.setDoOutput(false);
        connection.setRequestProperty("Authorization", "Bearer " + apiKey);
        return readResponse(connection);
    }

    private HttpURLConnection openConnection(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(60_000);
        connection.setReadTimeout(10 * 60_000);
        connection.setDoOutput(true);
        connection.setUseCaches(false);
        return connection;
    }

    private HttpResponse writeAndRead(HttpURLConnection connection, byte[] body) throws IOException {
        connection.setRequestProperty("Content-Length", String.valueOf(body.length));
        try (OutputStream output = connection.getOutputStream()) {
            output.write(body);
        }
        return readResponse(connection);
    }

    private HttpResponse readResponse(HttpURLConnection connection) throws IOException {
        int status = connection.getResponseCode();
        ByteArrayOutputStream response = new ByteArrayOutputStream();
        try {
            if (status >= 200 && status < 300) {
                copy(connection.getInputStream(), response);
            } else if (connection.getErrorStream() != null) {
                copy(connection.getErrorStream(), response);
            }
        } finally {
            connection.disconnect();
        }
        return new HttpResponse(status, response.toString("UTF-8"));
    }

    private JSONObject parseApiResponse(HttpResponse response) throws Exception {
        JSONObject payload;
        try {
            payload = response.body.trim().isEmpty() ? new JSONObject() : new JSONObject(response.body);
        } catch (JSONException error) {
            payload = new JSONObject();
            payload.put("raw", response.body.length() > 1200 ? response.body.substring(0, 1200) : response.body);
        }
        if (response.status < 200 || response.status >= 300) {
            throw new IOException("HTTP " + response.status + ": " + extractUpstreamMessage(payload));
        }
        return payload;
    }

    private JSONArray extractImages(JSONObject payload, String preferredFormat) throws JSONException {
        JSONArray images = new JSONArray();
        JSONArray data = payload.optJSONArray("data");
        if (data != null) {
            for (int index = 0; index < data.length(); index++) {
                JSONObject item = data.optJSONObject(index);
                if (item == null) continue;
                if (item.has("b64_json")) images.put(fromBase64Image(item.optString("b64_json"), preferredFormat));
                if (item.has("url")) {
                    JSONObject image = new JSONObject();
                    image.put("url", item.optString("url"));
                    image.put("filename", filename(preferredFormat));
                    image.put("sizeBytes", 0);
                    images.put(image);
                }
            }
        }
        JSONArray output = payload.optJSONArray("output");
        if (output != null) {
            for (int index = 0; index < output.length(); index++) {
                JSONObject item = output.optJSONObject(index);
                if (item != null && "image_generation_call".equals(item.optString("type")) && item.has("result")) {
                    images.put(fromBase64Image(item.optString("result"), preferredFormat));
                }
            }
        }
        return images;
    }

    private JSONObject fromBase64Image(String value, String preferredFormat) throws JSONException {
        Pattern pattern = Pattern.compile("^data:image/([a-zA-Z0-9.+-]+);base64,(.+)$", Pattern.DOTALL);
        Matcher matcher = pattern.matcher(value == null ? "" : value);
        String format = preferredFormat == null || preferredFormat.isEmpty() ? "png" : preferredFormat;
        String data = value == null ? "" : value;
        if (matcher.matches()) {
            format = "jpeg".equals(matcher.group(1)) ? "jpg" : matcher.group(1);
            data = matcher.group(2);
        }
        JSONObject image = new JSONObject();
        image.put("url", "data:image/" + ("jpg".equals(format) ? "jpeg" : format) + ";base64," + data);
        image.put("filename", filename(format));
        image.put("sizeBytes", Math.round(data.length() * 3.0 / 4.0));
        image.put("data", data);
        return image;
    }

    private void writeFormField(ByteArrayOutputStream body, String boundary, String name, String value) throws IOException {
        body.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(value.getBytes(StandardCharsets.UTF_8));
        body.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private void writeFileField(ByteArrayOutputStream body, String boundary, String name, String filename, String type, byte[] bytes) throws IOException {
        body.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(("Content-Disposition: form-data; name=\"" + name + "\"; filename=\"" + sanitizeFilename(filename) + "\"\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(("Content-Type: " + type + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(bytes);
        body.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private String sanitizeFilename(String filename) {
        String clean = filename == null || filename.trim().isEmpty() ? "image.png" : filename.trim();
        return clean.replace("\"", "").replace("\r", "").replace("\n", "");
    }

    private String imageEditPrompt(String prompt, String size) {
        if (!isLargeEditSize(size)) return prompt;
        return prompt + "\n\n请保持参考图主体与构图，按目标比例生成；当前图生图接口不稳定支持 2K/4K，已使用 auto 尺寸兼容请求。";
    }

    private boolean isLargeEditSize(String size) {
        Matcher matcher = Pattern.compile("^(\\d+)x(\\d+)$").matcher(size == null ? "" : size);
        if (!matcher.matches()) return false;
        return Integer.parseInt(matcher.group(1)) > 1536 || Integer.parseInt(matcher.group(2)) > 1536;
    }

    private String extractUpstreamMessage(JSONObject payload) {
        if (payload == null) return "接口请求失败";
        JSONObject error = payload.optJSONObject("error");
        if (error != null) {
            String message = error.optString("message", "");
            if (!message.isEmpty()) return message;
            String code = error.optString("code", "");
            if (!code.isEmpty()) return code;
        }
        String message = payload.optString("message", "");
        if (!message.isEmpty()) return message;
        String detail = payload.optString("detail", "");
        if (!detail.isEmpty()) return detail;
        String raw = payload.optString("raw", "");
        if (!raw.isEmpty()) return raw;
        return payload.toString();
    }

    private String cleanBaseUrl(String url) {
        return url == null ? "https://api.openai.com/v1" : url.replaceAll("/+$", "");
    }

    private String filename(String format) {
        String ext = "jpeg".equals(format) ? "jpg" : (format == null || format.isEmpty() ? "png" : format);
        return "gpt-image2-" + System.currentTimeMillis() + "." + ext;
    }

    private byte[] decodeImageUrl(String imageUrl) throws IOException {
        if (imageUrl == null || imageUrl.isEmpty()) throw new IOException("图片地址为空");
        Matcher dataUrl = Pattern.compile("^data:image/[a-zA-Z0-9.+-]+;base64,(.+)$", Pattern.DOTALL).matcher(imageUrl);
        if (dataUrl.matches()) {
            return Base64.decode(dataUrl.group(1), Base64.DEFAULT);
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(imageUrl).openConnection();
        connection.setConnectTimeout(30_000);
        connection.setReadTimeout(120_000);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try {
            copy(connection.getInputStream(), output);
        } finally {
            connection.disconnect();
        }
        return output.toByteArray();
    }

    private void saveToDownloads(String filename, byte[] bytes) throws IOException {
        String clean = sanitizeFilename(filename);
        String mimeType = mimeTypeForName(clean);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, clean);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/GPT-Image2");
            Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("无法创建图片文件");
            try (OutputStream output = getContentResolver().openOutputStream(uri)) {
                if (output == null) throw new IOException("无法写入图片文件");
                output.write(bytes);
            }
            return;
        }
        if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE_PERMISSION_REQUEST);
            throw new IOException("请授予存储权限后重试保存");
        }
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, clean);
        values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
        Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("无法创建图片文件");
        try (OutputStream output = getContentResolver().openOutputStream(uri)) {
            if (output == null) throw new IOException("无法写入图片文件");
            output.write(bytes);
        }
    }

    private String mimeTypeForName(String name) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        return "image/png";
    }

    private void postBridgeResult(String callbackId, JSONObject result) {
        String script = "window.__imageBridgeCallbacks && window.__imageBridgeCallbacks[" +
                JSONObject.quote(callbackId) + "] && window.__imageBridgeCallbacks[" +
                JSONObject.quote(callbackId) + "](" + JSONObject.quote(result.toString()) + ");";
        runOnUiThread(() -> webView.evaluateJavascript(script, null));
    }

    private void copy(java.io.InputStream input, ByteArrayOutputStream output) throws IOException {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            output.write(buffer, 0, read);
        }
    }

    private static class HttpResponse {
        final int status;
        final String body;

        HttpResponse(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }
}
