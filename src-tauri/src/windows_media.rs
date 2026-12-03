//! Decode with installed Windows codecs, apply EXIF orientation, and run local OCR when available.
use std::{fs, path::Path};
use windows::{
    core::HSTRING,
    Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapEncoder, BitmapPixelFormat, BitmapTransform,
        ColorManagementMode, ExifOrientationMode, SoftwareBitmap,
    },
    Media::Ocr::OcrEngine,
    Storage::{FileAccessMode, StorageFile},
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

pub(super) const NEEDS_CODEC: &str =
    "Windows 当前无法解码此 HEIC/HEIF 图片。可安装相应图像扩展，或导出原件。";

pub(super) fn decode(source: &Path, preview: &Path, recognize: bool) -> Result<String, String> {
    // WinRT's synchronous completion wait requires a non-UI MTA thread. Some
    // callers (including direct import) may already have a different apartment.
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                unsafe { RoInitialize(RO_INIT_MULTITHREADED) }
                    .map_err(|_| "Windows 图像服务不可用")?;
                struct Apartment;
                impl Drop for Apartment {
                    fn drop(&mut self) {
                        unsafe { RoUninitialize() };
                    }
                }
                let _apartment = Apartment;
                transcode(source, preview, recognize)
            })
            .join()
            .map_err(|_| "Windows 图像处理未完成")?
    })
}

fn storage_file(path: &Path) -> windows::core::Result<StorageFile> {
    let name = HSTRING::from(dunce::simplified(path).as_os_str());
    StorageFile::GetFileFromPathAsync(&name)?.join()
}

fn transcode(source: &Path, preview: &Path, recognize: bool) -> Result<String, String> {
    let read_error = |_| "Windows 无法读取该图片";
    let source_file = storage_file(source).map_err(read_error)?;
    let stream = source_file
        .OpenAsync(FileAccessMode::Read)
        .and_then(|op| op.join())
        .map_err(read_error)?;
    let decoder = BitmapDecoder::CreateAsync(&stream)
        .and_then(|op| op.join())
        .map_err(|error| {
            let heif = source
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("heic") || e.eq_ignore_ascii_case("heif"));
            if heif && matches!(error.code().0 as u32, 0x88982F50 | 0x88982F07) {
                NEEDS_CODEC
            } else {
                "Windows 无法解码这张图片"
            }
        })?;
    let bitmap = preview_bitmap(&decoder).map_err(|_| "Windows 无法生成此图片的缩略图")?;
    fs::File::create_new(preview).map_err(|_| "无法创建图片预览")?;
    write_jpeg(preview, &bitmap).map_err(|_| "无法保存 Windows 图片预览")?;
    if !recognize {
        return Ok(String::new());
    }
    // No optical recognition results are synthesized from a missing engine or language pack.
    Ok(ocr(&bitmap).unwrap_or_else(|_| "（本机文字识别未完成）".into()))
}

fn preview_bitmap(decoder: &BitmapDecoder) -> windows::core::Result<SoftwareBitmap> {
    let width = decoder.PixelWidth()?;
    let height = decoder.PixelHeight()?;
    let longest = width.max(height);
    let transform = BitmapTransform::new()?;
    if longest > 3200 {
        transform.SetScaledWidth(((u64::from(width) * 3200 / u64::from(longest)) as u32).max(1))?;
        transform
            .SetScaledHeight(((u64::from(height) * 3200 / u64::from(longest)) as u32).max(1))?;
    }
    decoder
        .GetSoftwareBitmapTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Ignore,
            &transform,
            ExifOrientationMode::RespectExifOrientation,
            ColorManagementMode::ColorManageToSRgb,
        )?
        .join()
}

fn write_jpeg(preview: &Path, bitmap: &SoftwareBitmap) -> windows::core::Result<()> {
    let file = storage_file(preview)?;
    let stream = file.OpenAsync(FileAccessMode::ReadWrite)?.join()?;
    let encoder = BitmapEncoder::CreateAsync(BitmapEncoder::JpegEncoderId()?, &stream)?.join()?;
    encoder.SetSoftwareBitmap(bitmap)?;
    encoder.FlushAsync()?.join()
}

fn ocr(bitmap: &SoftwareBitmap) -> windows::core::Result<String> {
    let result = OcrEngine::TryCreateFromUserProfileLanguages()?
        .RecognizeAsync(bitmap)?
        .join()?;
    let mut text = Vec::new();
    for line in result.Lines()? {
        text.push(line.Text()?.to_string());
    }
    Ok(text.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn jpeg_preview_can_be_decoded_again_without_ocr() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("中文 image.png");
        fs::write(&source, include_bytes!("../icons/icon.png")).unwrap();
        let first = temp.path().join("first.jpg");
        assert_eq!(decode(&source, &first, false).unwrap(), "");
        assert!(fs::read(&first).unwrap().starts_with(&[0xff, 0xd8, 0xff]));
        assert!(decode(&first, &temp.path().join("second.jpg"), false).is_ok());
    }
}
