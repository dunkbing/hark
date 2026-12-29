//! SF Symbols, macOS's own icons, drawn as templates the app tints.

use objc2::AnyThread;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSDeviceRGBColorSpace, NSFontWeightRegular,
    NSGraphicsContext, NSImage, NSImageSymbolConfiguration,
};
use objc2_foundation::{
    NSDataBase64EncodingOptions, NSDictionary, NSPoint, NSRect, NSSize, NSString,
};

/// The side of the square a symbol is drawn in, which the widest ones fill.
const SIDE: f64 = 22.0;
/// The text size it goes with, a little over the controls' 13.
const TEXT: f64 = 14.0;
const SCALE: f64 = 2.0;

/// The symbol `name` as a `data:` URI of a PNG; `None` when macOS has none.
pub fn image(name: &str) -> Option<String> {
    let symbol = NSImage::imageWithSystemSymbolName_accessibilityDescription(
        &NSString::from_str(name),
        None,
    )?;
    // SAFETY: a constant of AppKit.
    let weight = unsafe { NSFontWeightRegular };
    let sized = NSImageSymbolConfiguration::configurationWithPointSize_weight(TEXT, weight);
    let symbol = symbol.imageWithSymbolConfiguration(&sized)?;
    let pixels = (SIDE * SCALE) as isize;
    // SAFETY: without planes AppKit makes the memory; the layout is 8-bit RGBA.
    let bitmap = unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(), std::ptr::null_mut(), pixels, pixels, 8, 4, true, false, NSDeviceRGBColorSpace, 0, 0,
        )
    }?;
    bitmap.setSize(NSSize::new(SIDE, SIDE));
    let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
    let size = symbol.size();
    let at = |space: f64| (space / 2.0 * SCALE).round() / SCALE;
    NSGraphicsContext::saveGraphicsState_class();
    NSGraphicsContext::setCurrentContext(Some(&context));
    symbol.drawInRect(NSRect::new(
        NSPoint::new(at(SIDE - size.width), at(SIDE - size.height)),
        size,
    ));
    context.flushGraphics();
    NSGraphicsContext::restoreGraphicsState_class();
    // SAFETY: no properties are given, so none has a wrong type.
    let png = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }?;
    let text = png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty());
    Some(format!("data:image/png;base64,{text}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn draws_the_symbols_macos_has() {
        assert!(super::image("trash").is_some_and(|i| i.len() > 200));
        assert!(super::image("no.such.symbol").is_none());
    }
}
