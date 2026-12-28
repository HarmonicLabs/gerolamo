package dev.harmoniclabs.gerolamo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Foreground service that unpacks the bundled root (config + built UI) and runs
 * the single Bun-compiled Gerolamo binary (shell + node in one executable).
 */
public class GerolamoService extends Service {
    private static final String TAG = "gerolamo";
    private static final String CHANNEL = "gerolamo";
    private Process proc;

    @Override
    public void onCreate() {
        super.onCreate();
        postNotification();
    }

    private void postNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Gerolamo node", NotificationManager.IMPORTANCE_LOW);
        nm.createNotificationChannel(ch);
        PendingIntent pi = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
                .setContentTitle("Gerolamo")
                .setContentText("Node running")
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentIntent(pi)
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(1, n);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (proc == null) {
            Thread t = new Thread(this::runNode, "gerolamo-node");
            t.start();
        }
        return START_STICKY;
    }

    private void runNode() {
        try {
            File root = new File(getFilesDir(), "root");
            File home = new File(getFilesDir(), "home");
            File tmp = new File(getFilesDir(), "tmp");
            home.mkdirs();
            tmp.mkdirs();

            long versionCode = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
            File marker = new File(root, ".version");
            // lastUpdateTime changes on every install, so a new APK always ships its fresh UI/config bundle.
            if (!marker.exists() || !String.valueOf(versionCode).equals(readText(marker))) {
                deleteTree(root);
                root.mkdirs();
                unzipAsset("root.zip", root);
                writeText(marker, String.valueOf(versionCode));
            }

            String libDir = getApplicationInfo().nativeLibraryDir;
            File bin = new File(libDir, "libgerolamo.so");
            if (!bin.canExecute()) {
                bin = copyExecutable(bin);
            }
            ProcessBuilder pb = new ProcessBuilder(bin.getAbsolutePath());
            pb.directory(root);
            pb.redirectErrorStream(true);
            Map<String, String> env = pb.environment();
            env.put("HOME", home.getAbsolutePath());
            env.put("TMPDIR", tmp.getAbsolutePath());
            env.put("GEROLAMO_ANDROID_ROOT", root.getAbsolutePath());
            env.put("GEROLAMO_ANDROID_LIBDIR", libDir);
            env.put("LD_LIBRARY_PATH", libDir);
            pb.redirectOutput(ProcessBuilder.Redirect.appendTo(new File(home, "shell.log")));
            proc = pb.start();
            Log.i(TAG, "started " + bin);
            int code = proc.waitFor();
            Log.i(TAG, "shell exited " + code);
        } catch (Throwable t) {
            Log.e(TAG, "node run failed", t);
            writeText(new File(getFilesDir(), "error.txt"), Log.getStackTraceString(t));
        }
    }

    private File copyExecutable(File src) throws Exception {
        File dir = new File(getFilesDir(), "bin");
        dir.mkdirs();
        File dst = new File(dir, "gerolamo");
        try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        dst.setExecutable(true, false);
        return dst;
    }

    private void unzipAsset(String name, File dest) throws Exception {
        try (ZipInputStream z = new ZipInputStream(getAssets().open(name))) {
            ZipEntry e;
            byte[] buf = new byte[1 << 16];
            while ((e = z.getNextEntry()) != null) {
                File f = new File(dest, e.getName());
                if (!f.getCanonicalPath().startsWith(dest.getCanonicalPath())) continue;
                if (e.isDirectory()) {
                    f.mkdirs();
                } else {
                    f.getParentFile().mkdirs();
                    try (OutputStream out = new FileOutputStream(f)) {
                        int n;
                        while ((n = z.read(buf)) > 0) out.write(buf, 0, n);
                    }
                }
            }
        }
    }

    private static void deleteTree(File f) {
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        f.delete();
    }

    private static String readText(File f) {
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int n = in.read(b);
            return new String(b, 0, Math.max(n, 0), StandardCharsets.UTF_8).trim();
        } catch (Exception e) {
            return "";
        }
    }

    private static void writeText(File f, String s) {
        try (OutputStream out = new FileOutputStream(f)) {
            out.write(s.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            Log.w(TAG, "write failed " + f, e);
        }
    }

    @Override
    public void onDestroy() {
        if (proc != null) proc.destroy();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
