//! The small picture of an image (owner, 2026-12-29): it is kept in the row that names the file, so every computer shows it at
//! once; the original is fetched (`stored.rs`) only when somebody enlarges it. The page makes its own with a canvas
//! (page/messages/messageFiles.ts `look`); this one is for files an agent hands over, where no page is open.
use super::*;
use image::codecs::{gif::GifDecoder, jpeg::{JpegDecoder, JpegEncoder}, png::PngDecoder, webp::WebPDecoder};
use image::{imageops, DynamicImage, ExtendedColorType, ImageDecoder, RgbaImage};
use std::io::Cursor;

pub const START: &str = "data:image/jpeg;base64,";
/// Characters of one, `START` included.
pub const MAX: usize = 46 * 1024;
/// Longest edge and JPEG quality, tried in this order until it is small enough. As in the page.
const STEPS: [(u32, u8); 4] = [(640, 75), (640, 55), (420, 55), (280, 50)];
/// Bytes of a file, and of its pixels, that are still opened: a call has 128 MiB for everything.
const FILE_MAX: i64 = 8 * 1024 * 1024;
const PIXELS_MAX: u64 = 48 * 1024 * 1024;

pub struct Small {
    pub picture: String,
    pub width: u32,
    pub height: u32,
}

/// Of the file at `path` (inside the project). `None` for one that is no picture this can read, or too large: a missing small
/// picture never keeps a question or a message from going out.
pub fn of_file(ctx: &Ctx, path: &str) -> Option<Small> {
    let size = ctx.op("project.stat", json!({ "path": path })).ok()?["size"].as_f64()?;
    if size > FILE_MAX as f64 {
        return None;
    }
    let content = to_js_string(&ctx.op("project.readFileBase64", json!({ "path": path })).ok()?);
    small(unbase64(&content)?)
}

/// By its first bytes, and only the four kinds a board takes: `ImageReader` would link every kind the library knows, which
/// doubled the time this backend takes to build.
fn small(bytes: Vec<u8>) -> Option<Small> {
    let kind = |start: &[u8]| bytes.starts_with(start);
    let input = Cursor::new(&bytes);
    let image = if kind(b"\x89PNG") {
        pixels(PngDecoder::new(input).ok()?)
    } else if kind(&[0xFF, 0xD8, 0xFF]) {
        pixels(JpegDecoder::new(input).ok()?)
    } else if kind(b"RIFF") {
        pixels(WebPDecoder::new(input).ok()?)
    } else if kind(b"GIF8") {
        pixels(GifDecoder::new(input).ok()?)
    } else {
        None
    }?;
    let (width, height) = image.dimensions();
    STEPS.iter().find_map(|(edge, quality)| {
        let scale = (f64::from(*edge) / f64::from(width.max(height))).min(1.0);
        let to = |n: u32| ((f64::from(n) * scale).round() as u32).max(1);
        let shown = on_white(&imageops::thumbnail(&image, to(width), to(height)));
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, *quality).encode(&shown, to(width), to(height), ExtendedColorType::Rgb8).ok()?;
        let picture = format!("{START}{}", base64(&jpeg));
        (picture.len() <= MAX).then_some(Small { picture, width, height })
    })
}

fn pixels(decoder: impl ImageDecoder) -> Option<RgbaImage> {
    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 || decoder.total_bytes().max(u64::from(width) * u64::from(height) * 4) > PIXELS_MAX {
        return None;
    }
    Some(DynamicImage::from_decoder(decoder).ok()?.into_rgba8())
}

/// Red, green and blue of every pixel: a JPEG has no see-through places.
fn on_white(image: &RgbaImage) -> Vec<u8> {
    let over = |c: u8, a: u8| ((u32::from(c) * u32::from(a) + 255 * (255 - u32::from(a))) / 255) as u8;
    image.pixels().flat_map(|p| [over(p.0[0], p.0[3]), over(p.0[1], p.0[3]), over(p.0[2], p.0[3])]).collect()
}

fn unbase64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut held, mut bits) = (0u32, 0);
    for c in text.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        let six = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        held = (held << 6) | u32::from(six);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((held >> bits) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbImage;

    fn png(image: DynamicImage) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        image.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }
    fn back(small: &Small) -> DynamicImage {
        image::load_from_memory(&unbase64(small.picture.strip_prefix(START).unwrap()).unwrap()).unwrap()
    }

    #[test]
    fn a_large_picture_becomes_a_small_one_and_keeps_its_own_size_beside() {
        let made = small(png(DynamicImage::ImageRgb8(RgbImage::from_fn(1600, 900, |x, y| image::Rgb([(x % 251) as u8, (y % 241) as u8, 90]))))).unwrap();
        assert_eq!((made.width, made.height), (1600, 900));
        assert!(made.picture.len() <= MAX);
        assert!(back(&made).width() <= 640);
    }

    #[test]
    fn noise_still_fits_and_a_small_picture_is_not_made_larger() {
        let mut n = 7u32;
        let noise = RgbImage::from_fn(1200, 1200, |_, _| {
            n = n.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            image::Rgb([(n >> 24) as u8, (n >> 16) as u8, (n >> 8) as u8])
        });
        assert!(small(png(DynamicImage::ImageRgb8(noise))).unwrap().picture.len() <= MAX);
        assert_eq!(back(&small(png(DynamicImage::new_rgb8(40, 20))).unwrap()).width(), 40);
    }

    #[test]
    fn see_through_places_are_white_and_what_is_no_picture_gives_none() {
        let clear = small(png(DynamicImage::new_rgba8(8, 8))).unwrap();
        assert!(back(&clear).to_rgb8().pixels().all(|p| p.0.iter().all(|c| *c > 250)));
        assert!(small(b"<svg/>".to_vec()).is_none());
        assert_eq!(unbase64(&base64(b"any carnal pleas")).unwrap(), b"any carnal pleas");
    }
}
