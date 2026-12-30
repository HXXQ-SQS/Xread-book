#!/usr/bin/env python3
"""Build the signed Mojuan Reader Android APK without Gradle.

Requires:
  - Android SDK platform android-36 and build-tools 36.0.0
  - JDK 17+ (JAVA_HOME)
  - The web reader in ../index.html, ../css, ../src, ../assets

Usage:
  python android/build_apk.py
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ANDROID = Path(__file__).resolve().parent
PROJECT = ANDROID.parent
WORKSPACE = PROJECT.parent
BUILD = ANDROID / "build"
DIST = ANDROID / "dist"

PACKAGE_NAME = "com.mojuan.reader"
VERSION_CODE = "7"
VERSION_NAME = "1.0.7"
OUTPUT = WORKSPACE / f"X阅读器-v{VERSION_NAME}.apk"
MIN_SDK = "24"
TARGET_SDK = "34"
KS_PASS = os.environ.get("MOJUAN_KS_PASS", "changeit")  # 公开包不含私钥；首次构建会自建一把本地自签密钥
KS_ALIAS = "mojuan"
KEYSTORE = ANDROID / "mojuan-reader.jks"


def find_sdk() -> Path:
    candidates = [
        os.environ.get("ANDROID_HOME"),
        os.environ.get("ANDROID_SDK_ROOT"),
        str(Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk"),
        str(Path.home() / "AppData" / "Local" / "Android" / "Sdk"),
    ]
    for value in candidates:
        if value and (Path(value) / "platforms").is_dir():
            return Path(value)
    raise SystemExit("Android SDK not found. Set ANDROID_HOME.")


def run(cmd: list[str], cwd: Path | None = None) -> subprocess.CompletedProcess:
    print("+", " ".join(str(part) for part in cmd[:3]), "..." if len(cmd) > 3 else "")
    done = subprocess.run(cmd, cwd=str(cwd) if cwd else None, text=True, encoding="utf-8", errors="replace", capture_output=True)
    if done.returncode != 0:
        sys.stderr.write(done.stdout)
        sys.stderr.write(done.stderr)
        raise SystemExit(f"command failed with exit code {done.returncode}")
    return done


def copy_web_assets(www: Path) -> None:
    www.mkdir(parents=True, exist_ok=True)
    for name in ("index.html", "manifest.webmanifest"):
        shutil.copy2(PROJECT / name, www / name)
    shutil.copytree(PROJECT / "css", www / "css")
    (www / "src").mkdir(parents=True, exist_ok=True)
    for name in ("app.js", "db.js", "parsers.js", "sample.js"):
        shutil.copy2(PROJECT / "src" / name, www / "src" / name)
    shutil.copytree(PROJECT / "src" / "vendor", www / "src" / "vendor")
    shutil.copytree(PROJECT / "src" / "formats", www / "src" / "formats")
    shutil.copytree(PROJECT / "assets", www / "assets")


def main() -> int:
    sdk = find_sdk()
    android_jar = sdk / "platforms" / "android-36" / "android.jar"
    if not android_jar.exists():
        raise SystemExit(f"android.jar not found: {android_jar}")
    build_tools = sdk / "build-tools" / "36.0.0"
    aapt2 = build_tools / "aapt2.exe"
    zipalign = build_tools / "zipalign.exe"
    d8_bat = build_tools / "d8.bat"
    apksigner_bat = build_tools / "apksigner.bat"
    for tool in (aapt2, zipalign, d8_bat, apksigner_bat):
        if not tool.exists():
            raise SystemExit(f"build tool not found: {tool}")

    java_home = os.environ.get("JAVA_HOME")
    if not java_home:
        raise SystemExit("JAVA_HOME is not set.")
    javac = Path(java_home) / "bin" / "javac.exe"
    keytool = Path(java_home) / "bin" / "keytool.exe"
    if not javac.exists() or not keytool.exists():
        raise SystemExit("javac/keytool not found under JAVA_HOME/bin")

    if BUILD.exists():
        shutil.rmtree(BUILD)
    for sub in ("gen", "classes", "dex", "assets"):
        (BUILD / sub).mkdir(parents=True, exist_ok=True)
    DIST.mkdir(parents=True, exist_ok=True)

    # 1. Pack the current web reader into assets/www.
    copy_web_assets(BUILD / "assets" / "www")
    shutil.copy2(ANDROID / "assets" / "transfer.html", BUILD / "assets" / "transfer.html")
    web_files = sorted(p.relative_to(BUILD / "assets") for p in (BUILD / "assets").rglob("*") if p.is_file())
    print(f"web assets: {len(web_files)} files")

    # 2. Compile resources and manifest.
    res_zip = BUILD / "res.zip"
    base_apk = BUILD / "base.apk"
    run([str(aapt2), "compile", "--dir", str(ANDROID / "res"), "-o", str(res_zip)])
    run([
        str(aapt2), "link",
        "-o", str(base_apk),
        "-I", str(android_jar),
        "--manifest", str(ANDROID / "AndroidManifest.xml"),
        "--java", str(BUILD / "gen"),
        "-R", str(res_zip),
        "-A", str(BUILD / "assets"),
        "--min-sdk-version", MIN_SDK,
        "--target-sdk-version", TARGET_SDK,
        "--version-code", VERSION_CODE,
        "--version-name", VERSION_NAME,
        "--auto-add-overlay",
    ])

    # 3. Compile Java sources (MainActivity + generated R).
    sources = sorted((ANDROID / "src").rglob("*.java")) + sorted((BUILD / "gen").rglob("*.java"))
    argfile = BUILD / "java-sources.txt"
    argfile.write_text("\n".join(f'"{p.as_posix()}"' for p in sources), encoding="utf-8")
    run([
        str(javac),
        "--release", "11",
        "-encoding", "UTF-8",
        "-classpath", str(android_jar),
        "-d", str(BUILD / "classes"),
        f"@{argfile}",
    ])
    print(f"compiled Java sources: {len(sources)}")

    # 4. Package classes into a jar for D8.
    classes_jar = BUILD / "classes.jar"
    with zipfile.ZipFile(classes_jar, "w", zipfile.ZIP_DEFLATED) as jar:
        for p in (BUILD / "classes").rglob("*.class"):
            jar.write(p, p.relative_to(BUILD / "classes").as_posix())

    run([
        "cmd", "/c", str(d8_bat),
        "--release",
        "--lib", str(android_jar),
        "--min-api", MIN_SDK,
        "--output", str(BUILD / "dex"),
        str(classes_jar),
    ])
    classes_dex = BUILD / "dex" / "classes.dex"
    if not classes_dex.exists():
        raise SystemExit("D8 did not produce classes.dex")

    # 5. Add classes.dex to the resource APK, preserving existing entry modes.
    unsigned_apk = BUILD / "unsigned.apk"
    with zipfile.ZipFile(base_apk, "r") as zin, zipfile.ZipFile(unsigned_apk, "w") as zout:
        for info in zin.infolist():
            zout.writestr(info, zin.read(info.filename))
        zout.write(classes_dex, "classes.dex", compress_type=zipfile.ZIP_DEFLATED)

    aligned_apk = BUILD / "aligned.apk"
    run([str(zipalign), "-f", "-p", "4", str(unsigned_apk), str(aligned_apk)])

    # 6. Create a local signing key once, then sign v1/v2/v3.
    if not KEYSTORE.exists():
        run([
            str(keytool), "-genkeypair",
            "-keystore", str(KEYSTORE),
            "-storepass", KS_PASS,
            "-keypass", KS_PASS,
            "-alias", KS_ALIAS,
            "-keyalg", "RSA",
            "-keysize", "2048",
            "-validity", "10000",
            "-dname", "CN=Mojuan Reader, OU=Local, O=Mojuan, L=Local, ST=Local, C=CN",
        ])

    # 旧产物可能被文件管理器 / 预览面板占用，无法删除或覆盖时换一个文件名
    sign_out = OUTPUT
    if OUTPUT.exists():
        try:
            OUTPUT.unlink()
        except OSError:
            n = 2
            while (WORKSPACE / f"X阅读器-v{VERSION_NAME}-{n}.apk").exists():
                n += 1
            sign_out = WORKSPACE / f"X阅读器-v{VERSION_NAME}-{n}.apk"
            print(f"note: {OUTPUT.name} is in use; writing to {sign_out.name} instead")
    run([
        "cmd", "/c", str(apksigner_bat), "sign",
        "--ks", str(KEYSTORE),
        "--ks-key-alias", KS_ALIAS,
        "--ks-pass", f"pass:{KS_PASS}",
        "--key-pass", f"pass:{KS_PASS}",
        "--v1-signing-enabled", "true",
        "--v2-signing-enabled", "true",
        "--v3-signing-enabled", "true",
        "--out", str(sign_out),
        str(aligned_apk),
    ])

    # 7. Verify and leave a copy in android/dist.
    shutil.copy2(sign_out, DIST / sign_out.name)
    verify = run([
        "cmd", "/c", str(apksigner_bat), "verify",
        "--verbose", "--print-certs", str(sign_out),
    ])
    print("\n".join(line for line in (verify.stdout + verify.stderr).splitlines()[:14]))
    badging = run([str(aapt2), "dump", "badging", str(sign_out)])
    for line in badging.stdout.splitlines():
        if line.startswith(("package:", "sdkVersion:", "targetSdkVersion:", "application-label:", "launchable-activity:")):
            print(line)

    with zipfile.ZipFile(sign_out) as z:
        names = set(z.namelist())
        required = {"AndroidManifest.xml", "classes.dex", "resources.arsc", "assets/www/index.html", "assets/www/src/app.js"}
        missing = required - names
        if missing:
            raise SystemExit(f"APK is missing expected files: {sorted(missing)}")
        print(f"APK: {sign_out}")
        print(f"APK size: {sign_out.stat().st_size / 1024 / 1024:.2f} MB, entries: {len(names)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
