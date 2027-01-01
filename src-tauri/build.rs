fn main() {
    println!("cargo:rerun-if-changed=tauri.conf.json");
    let config: serde_json::Value =
        serde_json::from_str(include_str!("tauri.conf.json")).expect("valid Tauri config");
    let build = config
        .pointer("/bundle/macOS/bundleVersion")
        .and_then(|v| v.as_str())
        .expect("Inkstone build number");
    println!("cargo:rustc-env=INKSTONE_BUNDLE_BUILD={build}");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let arch = if std::env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
            "arm64"
        } else {
            "x86_64"
        };
        let mut objects = Vec::new();
        println!("cargo:rerun-if-changed=native/aji.h");
        for source in ["native/media.m", "native/window_lifecycle.m", "native/motuan.m", "native/document_pdf.m", "native/work_desktop.m", "native/work_computer.m"] {
            println!("cargo:rerun-if-changed={source}");
            let object = out
                .join(std::path::Path::new(source).file_stem().unwrap())
                .with_extension("o");
            assert!(std::process::Command::new("clang")
                .args([
                    "-arch",
                    arch,
                    "-mmacosx-version-min=13.0",
                    "-fobjc-arc",
                    "-c",
                    source,
                    "-o"
                ])
                .arg(&object)
                .status()
                .unwrap()
                .success());
            objects.push(object);
            println!("cargo:rerun-if-changed={source}");
        }
        assert!(std::process::Command::new("ar")
            .arg("rcs")
            .arg(out.join("libinkmedia.a"))
            .args(objects)
            .status()
            .unwrap()
            .success());
        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=inkmedia");
        for framework in [
            "AppKit",
            "ApplicationServices",
            "Carbon",
            "WebKit",
            "PDFKit",
            "Foundation",
            "Vision",
            "ImageIO",
            "CoreGraphics",
            "CoreML",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    if std::env::var("TARGET").is_ok_and(|t| t.ends_with("-windows-msvc")) {
        // The library test harness also imports TaskDialogIndirect through rfd.
        // Put the common-controls v6 dependency on each linked executable.
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");
        let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
            .expect("build Windows application resources");
    } else {
        tauri_build::build();
    }
}
