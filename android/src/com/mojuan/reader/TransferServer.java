package com.mojuan.reader;

import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

import fi.iki.elonen.NanoHTTPD;

/**
 * 局域网传书服务：内嵌 NanoHTTPD（BSD-3-Clause，fi.iki.elonen.NanoHTTPD 2.3.1），
 * 电脑浏览器访问 http://手机IP:端口/ 即可上传书籍；上传完成后由 WebView 通过
 * 本地拦截地址 /__incoming/&lt;id&gt; 读取并导入书架。
 *
 * 该服务只在用户主动开启「设置 › 传书」时启动，停止或退出页面即关闭。
 */
public final class TransferServer extends NanoHTTPD {
    public interface Listener {
        void onReceived(String id, String name);
    }

    public static final int[] PORTS = {8080, 8081, 8082, 8083, 8084, 8085, 8086, 8087, 8088};
    private static final long MAX_UPLOAD_BYTES = 200L * 1024L * 1024L;
    private static final String ID_PATTERN = "[a-f0-9]{32}";
    private static final Set<String> SUPPORTED_EXT = new HashSet<>(Arrays.asList(
            "txt", "epub", "pdf", "docx", "doc", "mobi", "azw3", "azw", "prc", "pdb",
            "fb2", "fbz", "cbz", "cbr", "cb7", "cbt", "chm", "rtf", "odt",
            "md", "markdown", "mdown", "mkd", "mdtext", "html", "htm", "xhtml", "mht"
    ));

    private final File incomingDir;
    private final String pageHtml;
    private final Listener listener;

    public TransferServer(int port, File incomingDir, String pageHtml, Listener listener) {
        super("0.0.0.0", port);
        this.incomingDir = incomingDir;
        this.pageHtml = pageHtml;
        this.listener = listener;
    }

    @Override
    public Response serve(IHTTPSession session) {
        String uri = session.getUri();
        Method method = session.getMethod();
        if (Method.GET.equals(method) && ("/".equals(uri) || "/index.html".equals(uri))) {
            return newFixedLengthResponse(Response.Status.OK, "text/html", pageHtml);
        }
        if (Method.GET.equals(method) && "/api/info".equals(uri)) {
            return json(Response.Status.OK, "{\"app\":\"X阅读器\",\"ok\":true}");
        }
        if (Method.POST.equals(method) && "/upload".equals(uri)) {
            return handleUpload(session);
        }
        return json(Response.Status.NOT_FOUND, "{\"ok\":false,\"error\":\"Not Found\"}");
    }

    private Response handleUpload(IHTTPSession session) {
        String name = sanitizeName(queryParam(session.getQueryParameterString(), "name"));
        if (name.isEmpty()) name = "未命名书籍.txt";
        if (!isSupported(name)) {
            return json(Response.Status.UNSUPPORTED_MEDIA_TYPE,
                    "{\"ok\":false,\"error\":\"不支持的格式，请选择书籍文件\"}");
        }
        String lengthHeader = session.getHeaders().get("content-length");
        long expected = -1;
        if (lengthHeader != null) {
            try {
                expected = Long.parseLong(lengthHeader);
                if (expected > MAX_UPLOAD_BYTES) {
                    return json(Response.Status.PAYLOAD_TOO_LARGE,
                            "{\"ok\":false,\"error\":\"文件超过 200MB，请先拆分\"}");
                }
            } catch (NumberFormatException ignored) { /* 以 EOF 兜底读取 */ }
        }

        String id = UUID.randomUUID().toString().replace("-", "");
        File part = new File(incomingDir, id + ".part");
        File target = new File(incomingDir, id);
        long total = 0;
        try (OutputStream out = new FileOutputStream(part)) {
            // 不能关闭 session.getInputStream()：它就是 NanoHTTPD 的 socket 输入流，
            // 提前关闭会导致响应写不回去（浏览器看到「网络中断」）。
            InputStream in = session.getInputStream();
            byte[] buffer = new byte[64 * 1024];
            // 有 Content-Length 时必须只读请求体长度：HTTP/1.1 keep-alive 下
            // 读取直到 EOF 会一直等到下一请求或读超时（即“Empty reply”）。
            long remaining = expected >= 0 ? expected : Long.MAX_VALUE;
            while (remaining > 0) {
                int want = (int) Math.min(buffer.length, remaining);
                int read = in.read(buffer, 0, want);
                if (read == -1) break;
                total += read;
                remaining -= read;
                if (total > MAX_UPLOAD_BYTES) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    return json(Response.Status.PAYLOAD_TOO_LARGE,
                            "{\"ok\":false,\"error\":\"文件超过 200MB，请先拆分\"}");
                }
                out.write(buffer, 0, read);
            }
        } catch (IOException error) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            Log.w("MojuanTransfer", "upload failed", error);
            return json(Response.Status.INTERNAL_ERROR, "{\"ok\":false,\"error\":\"写入失败，请重试\"}");
        }
        if (total <= 0) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            return json(Response.Status.BAD_REQUEST, "{\"ok\":false,\"error\":\"文件为空\"}");
        }
        if (!part.renameTo(target)) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            return json(Response.Status.INTERNAL_ERROR, "{\"ok\":false,\"error\":\"保存失败，请重试\"}");
        }
        try {
            writeUtf8(new File(incomingDir, id + ".name"), name);
        } catch (IOException ignored) { /* 名称仅用于显示，失败时回退默认名 */ }
        if (listener != null) {
            try { listener.onReceived(id, name); } catch (Exception ignored) { /* 页面回调失败不影响上传结果 */ }
        }
        return json(Response.Status.OK, "{\"ok\":true}");
    }

    private static Response json(Response.IStatus status, String body) {
        return newFixedLengthResponse(status, "application/json; charset=utf-8", body);
    }

    private static String queryParam(String query, String key) {
        if (query == null) return "";
        for (String part : query.split("&")) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            if (!key.equals(part.substring(0, eq))) continue;
            try {
                return URLDecoder.decode(part.substring(eq + 1), "UTF-8");
            } catch (Exception ignored) {
                return "";
            }
        }
        return "";
    }

    private static String sanitizeName(String raw) {
        String value = raw == null ? "" : raw;
        int slash = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'));
        if (slash >= 0) value = value.substring(slash + 1);
        value = value.replaceAll("[\\p{Cntrl}]", "").trim();
        if (value.length() > 180) {
            int dot = value.lastIndexOf('.');
            String ext = dot > 0 ? value.substring(dot) : "";
            value = value.substring(0, Math.max(1, 180 - ext.length())) + ext;
        }
        return value;
    }

    private static boolean isSupported(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".fb2.zip")) return true;
        int dot = lower.lastIndexOf('.');
        if (dot < 0) return false;
        return SUPPORTED_EXT.contains(lower.substring(dot + 1));
    }

    private static void writeUtf8(File file, String text) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static String readUtf8(File file) {
        try (InputStream in = new FileInputStream(file);
             BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line = reader.readLine();
            return line == null ? "" : line;
        } catch (IOException error) {
            return "";
        }
    }

    /** 有效的上传 id（32 位小写十六进制），避免路径穿越。 */
    public static boolean isValidId(String id) {
        return id != null && id.matches(ID_PATTERN);
    }

    public static List<String[]> listPending(File dir) {
        List<String[]> out = new ArrayList<>();
        File[] files = dir.listFiles();
        if (files == null) return out;
        for (File file : files) {
            String name = file.getName();
            if (!file.isFile() || !isValidId(name)) continue;
            String original = readUtf8(new File(dir, name + ".name"));
            if (original.isEmpty()) original = "未命名书籍.txt";
            out.add(new String[]{name, original, String.valueOf(file.length())});
        }
        out.sort((a, b) -> Long.compare(Long.parseLong(b[2]), Long.parseLong(a[2])));
        return out;
    }

    public static void deleteIncoming(File dir, String id) {
        if (!isValidId(id)) return;
        //noinspection ResultOfMethodCallIgnored
        new File(dir, id).delete();
        //noinspection ResultOfMethodCallIgnored
        new File(dir, id + ".name").delete();
    }
}
