package br.miragem.studio;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLConnection;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Plugin nativo Android do Miragem Studio:
 *  - HTTP/HTTPS sem CORS (HttpURLConnection; Digest e' feito em JS)
 *  - TCP persistente (Socket) para u501sh 2223 / ECP / portas
 *  - probePort / scan de LAN
 *  - salvar arquivos em Downloads (MediaStore)
 *  - abrir URL externa
 *  - segredos em SharedPreferences privado do app
 */
@CapacitorPlugin(name = "MiragemNative")
public class MiragemNativePlugin extends Plugin {
    private static final String PREFS = "miragem_secure";
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, TcpSession> sessions = new ConcurrentHashMap<>();
    private final AtomicInteger seq = new AtomicInteger(0);

    private static class TcpSession {
        Socket socket;
        InputStream in;
        OutputStream out;
    }

    private int intOr(PluginCall call, String key, int def) {
        Integer v = call.getInt(key);
        return v == null ? def : v;
    }

    private String strOr(PluginCall call, String key, String def) {
        String v = call.getString(key);
        return v == null ? def : v;
    }

    private void rejectAsync(PluginCall call, Exception e) {
        String msg = e.getMessage() == null ? e.toString() : e.getMessage();
        call.reject(msg, "ERR", e);
    }

    // ------------------------------------------------------------------ HTTP
    @PluginMethod
    public void request(PluginCall call) {
        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String url = call.getString("url");
                if (url == null) throw new IOException("missing url");
                String method = strOr(call, "method", "GET").toUpperCase();
                int timeout = intOr(call, "timeoutMs", 15000);
                int maxBytes = intOr(call, "maxBytes", 128 * 1024 * 1024);
                String bodyB64 = call.getString("bodyBase64");
                byte[] body = bodyB64 == null || bodyB64.isEmpty() ? null : Base64.decode(bodyB64, Base64.DEFAULT);

                URLConnection uc = new URL(url).openConnection();
                if (!(uc instanceof HttpURLConnection)) throw new IOException("not an http(s) URL");
                conn = (HttpURLConnection) uc;
                conn.setRequestMethod(method);
                conn.setConnectTimeout(timeout);
                conn.setReadTimeout(timeout);
                conn.setUseCaches(false);
                conn.setInstanceFollowRedirects(true);

                String headersJson = call.getString("headersJson");
                if (headersJson != null && !headersJson.isEmpty()) {
                    JSONObject hdrs = new JSONObject(headersJson);
                    java.util.Iterator<String> it = hdrs.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        String v = hdrs.optString(k, "");
                        String lk = k.toLowerCase();
                        if (lk.equals("content-length") || lk.equals("host")) continue;
                        conn.setRequestProperty(k, v);
                    }
                }
                boolean hasBodyMethod = !(method.equals("GET") || method.equals("HEAD") || method.equals("OPTIONS"));
                if (body != null || hasBodyMethod) {
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(body == null ? 0 : body.length);
                    OutputStream os = conn.getOutputStream();
                    if (body != null && body.length > 0) os.write(body);
                    os.flush();
                    os.close();
                }
                int status = conn.getResponseCode();
                InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                if (is != null) {
                    byte[] buf = new byte[16384];
                    int n;
                    int total = 0;
                    while ((n = is.read(buf)) > 0) {
                        total += n;
                        if (total > maxBytes) throw new IOException("response too large");
                        bos.write(buf, 0, n);
                    }
                    is.close();
                }
                JSObject headers = new JSObject();
                Map<String, List<String>> hf = conn.getHeaderFields();
                if (hf != null) {
                    for (Map.Entry<String, List<String>> e : hf.entrySet()) {
                        if (e.getKey() == null) continue;
                        StringBuilder sb = new StringBuilder();
                        List<String> vals = e.getValue();
                        if (vals != null) {
                            for (int i = 0; i < vals.size(); i++) {
                                if (i > 0) sb.append(", ");
                                sb.append(vals.get(i));
                            }
                        }
                        headers.put(e.getKey().toLowerCase(), sb.toString());
                    }
                }
                JSObject res = new JSObject();
                res.put("status", status);
                res.put("headers", headers);
                res.put("bodyBase64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                res.put("url", url);
                call.resolve(res);
            } catch (Exception e) {
                rejectAsync(call, e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    // ------------------------------------------------------------------ TCP
    @PluginMethod
    public void tcpOpen(PluginCall call) {
        executor.execute(() -> {
            try {
                String host = call.getString("host");
                int port = intOr(call, "port", 0);
                int timeout = intOr(call, "timeoutMs", 4000);
                if (host == null || port <= 0) throw new IOException("invalid host/port");
                Socket s = new Socket();
                s.connect(new InetSocketAddress(host, port), timeout);
                s.setSoTimeout(timeout);
                s.setTcpNoDelay(true);
                TcpSession sess = new TcpSession();
                sess.socket = s;
                sess.in = s.getInputStream();
                sess.out = s.getOutputStream();
                String id = "j" + seq.incrementAndGet();
                sessions.put(id, sess);
                JSObject res = new JSObject();
                res.put("id", id);
                call.resolve(res);
            } catch (Exception e) {
                rejectAsync(call, e);
            }
        });
    }

    @PluginMethod
    public void tcpWrite(PluginCall call) {
        executor.execute(() -> {
            try {
                String id = call.getString("id");
                TcpSession s = id == null ? null : sessions.get(id);
                if (s == null) throw new IOException("TCP session closed");
                byte[] data = Base64.decode(strOr(call, "dataBase64", ""), Base64.DEFAULT);
                s.out.write(data);
                s.out.flush();
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                rejectAsync(call, e);
            }
        });
    }

    @PluginMethod
    public void tcpRead(PluginCall call) {
        executor.execute(() -> {
            JSObject res = new JSObject();
            try {
                String id = call.getString("id");
                TcpSession s = id == null ? null : sessions.get(id);
                if (s == null) {
                    res.put("dataBase64", "");
                    res.put("closed", true);
                    call.resolve(res);
                    return;
                }
                int timeout = intOr(call, "timeoutMs", 3000);
                int maxBytes = Math.max(1, Math.min(intOr(call, "maxBytes", 65536), 8 * 1024 * 1024));
                s.socket.setSoTimeout(Math.max(1, timeout));
                int first;
                try {
                    first = s.in.read();
                } catch (SocketTimeoutException te) {
                    res.put("dataBase64", "");
                    res.put("closed", false);
                    res.put("timeout", true);
                    call.resolve(res);
                    return;
                }
                if (first < 0) {
                    res.put("dataBase64", "");
                    res.put("closed", true);
                    call.resolve(res);
                    return;
                }
                byte[] buf = new byte[maxBytes];
                buf[0] = (byte) first;
                int count = 1;
                boolean closed = false;
                while (count < maxBytes && s.in.available() > 0) {
                    int want = Math.min(maxBytes - count, Math.max(1, s.in.available()));
                    int n = s.in.read(buf, count, want);
                    if (n < 0) { closed = true; break; }
                    count += n;
                }
                byte[] out = new byte[count];
                System.arraycopy(buf, 0, out, 0, count);
                res.put("dataBase64", Base64.encodeToString(out, Base64.NO_WRAP));
                res.put("closed", closed);
                call.resolve(res);
            } catch (Exception e) {
                res.put("dataBase64", "");
                res.put("closed", true);
                res.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
                call.resolve(res);
            }
        });
    }

    @PluginMethod
    public void tcpClose(PluginCall call) {
        executor.execute(() -> {
            try {
                String id = call.getString("id");
                if (id != null) {
                    TcpSession s = sessions.remove(id);
                    if (s != null) {
                        try { s.socket.close(); } catch (Exception ignored) { }
                    }
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                rejectAsync(call, e);
            }
        });
    }

    // ------------------------------------------------------------------ rede
    @PluginMethod
    public void probePort(PluginCall call) {
        executor.execute(() -> {
            boolean open = false;
            Socket s = new Socket();
            try {
                String host = call.getString("host");
                int port = intOr(call, "port", 0);
                int timeout = intOr(call, "timeoutMs", 600);
                s.connect(new InetSocketAddress(host, port), timeout);
                open = true;
            } catch (Exception ignored) {
                open = false;
            } finally {
                try { s.close(); } catch (Exception ignored) { }
            }
            JSObject res = new JSObject();
            res.put("open", open);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void scan(PluginCall call) {
        executor.execute(() -> {
            try {
                String hostsJson = strOr(call, "hostsJson", "[]");
                String portsJson = strOr(call, "portsJson", "[8060,8090]");
                int timeout = intOr(call, "timeoutMs", 350);
                JSONArray hosts = new JSONArray(hostsJson);
                JSONArray ports = new JSONArray(portsJson);
                List<String> hostList = new ArrayList<>();
                List<Integer> portList = new ArrayList<>();
                for (int i = 0; i < hosts.length(); i++) hostList.add(hosts.getString(i));
                for (int i = 0; i < ports.length(); i++) portList.add(ports.getInt(i));
                List<Future<JSObject>> futures = new ArrayList<>();
                for (final String h : hostList) {
                    for (final int p : portList) {
                        futures.add(executor.submit(() -> {
                            Socket s = new Socket();
                            try {
                                s.connect(new InetSocketAddress(h, p), timeout);
                                JSObject o = new JSObject();
                                o.put("host", h);
                                o.put("port", p);
                                return o;
                            } catch (Exception e) {
                                return null;
                            } finally {
                                try { s.close(); } catch (Exception ignored) { }
                            }
                        }));
                    }
                }
                JSArray open = new JSArray();
                for (Future<JSObject> f : futures) {
                    try {
                        JSObject o = f.get();
                        if (o != null) open.put(o);
                    } catch (Exception ignored) { }
                }
                JSObject res = new JSObject();
                res.put("open", open);
                call.resolve(res);
            } catch (Exception e) {
                rejectAsync(call, e);
            }
        });
    }

    @PluginMethod
    public void localAddresses(PluginCall call) {
        executor.execute(() -> {
            JSArray arr = new JSArray();
            try {
                Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
                while (ifaces != null && ifaces.hasMoreElements()) {
                    NetworkInterface ni = ifaces.nextElement();
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    Enumeration<InetAddress> addrs = ni.getInetAddresses();
                    while (addrs.hasMoreElements()) {
                        InetAddress a = addrs.nextElement();
                        if (a.isLoopbackAddress() || a.isLinkLocalAddress()) continue;
                        String host = a.getHostAddress();
                        if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) continue;
                        JSObject o = new JSObject();
                        o.put("name", ni.getName());
                        o.put("address", host);
                        o.put("netmask", "");
                        arr.put(o);
                    }
                }
            } catch (Exception ignored) { }
            JSObject res = new JSObject();
            res.put("addresses", arr);
            call.resolve(res);
        });
    }

    // ------------------------------------------------------------------ arquivos / links / segredos
    @PluginMethod
    public void saveFile(PluginCall call) {
        executor.execute(() -> {
            try {
                String name = strOr(call, "name", "miragem.bin").replaceAll("[^A-Za-z0-9._-]", "_");
                String mime = strOr(call, "mime", "application/octet-stream");
                byte[] data = Base64.decode(strOr(call, "base64", ""), Base64.DEFAULT);
                String path;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Miragem Studio");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    ContentResolver resolver = getContext().getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new IOException("MediaStore insert failed");
                    OutputStream os = resolver.openOutputStream(uri);
                    if (os == null) throw new IOException("MediaStore open failed");
                    os.write(data);
                    os.flush();
                    os.close();
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(uri, values, null, null);
                    path = Environment.DIRECTORY_DOWNLOADS + "/Miragem Studio/" + name;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Miragem Studio");
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, name);
                    FileOutputStream fos = new FileOutputStream(f);
                    fos.write(data);
                    fos.flush();
                    fos.close();
                    path = f.getAbsolutePath();
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("path", path);
                res.put("bytes", data.length);
                call.resolve(res);
            } catch (Exception e) {
                rejectAsync(call, e);
            }
        });
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        try {
            String url = call.getString("url");
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                call.reject("only http(s) URLs");
                return;
            }
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("url", url);
            call.resolve(res);
        } catch (Exception e) {
            rejectAsync(call, e);
        }
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void secretSet(PluginCall call) {
        try {
            String key = call.getString("key");
            String value = strOr(call, "value", "");
            if (key == null || !key.matches("[A-Za-z0-9_.-]{1,64}")) { call.reject("invalid key"); return; }
            SharedPreferences.Editor ed = prefs().edit();
            if (value.isEmpty()) ed.remove(key); else ed.putString(key, value);
            ed.apply();
            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("encrypted", false);
            call.resolve(res);
        } catch (Exception e) {
            rejectAsync(call, e);
        }
    }

    @PluginMethod
    public void secretGet(PluginCall call) {
        try {
            String key = call.getString("key");
            if (key == null) { call.reject("invalid key"); return; }
            String v = prefs().getString(key, null);
            JSObject res = new JSObject();
            res.put("ok", v != null);
            res.put("value", v == null ? "" : v);
            call.resolve(res);
        } catch (Exception e) {
            rejectAsync(call, e);
        }
    }

    @PluginMethod
    public void secretDel(PluginCall call) {
        try {
            String key = call.getString("key");
            if (key != null) prefs().edit().remove(key).apply();
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            rejectAsync(call, e);
        }
    }

    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject res = new JSObject();
        res.put("platform", "android");
        res.put("version", "1.0.10");
        res.put("os", "android" + Build.VERSION.RELEASE);
        res.put("arch", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
        call.resolve(res);
    }

    @Override
    protected void handleOnDestroy() {
        for (String id : new ArrayList<>(Collections.list(sessions.keys()))) {
            TcpSession s = sessions.remove(id);
            if (s != null) { try { s.socket.close(); } catch (Exception ignored) { } }
        }
        super.handleOnDestroy();
    }
}
