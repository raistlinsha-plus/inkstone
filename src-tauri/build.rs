fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let arch = if std::env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
            "arm64"
        } else {
            "x86_64"
        };
        let mut objects = Vec::new();
        for source in ["native/media.m", "native/window_lifecycle.m"] {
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
            "Foundation",
            "Vision",
            "ImageIO",
            "CoreGraphics",
            "CoreML",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
