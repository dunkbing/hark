//! Windows' own icons, which are glyphs of a font it comes with: Segoe
//! Fluent Icons on Windows 11, Segoe MDL2 Assets on Windows 10.

use skrifa::{
    FontRef, MetadataProvider,
    instance::{LocationRef, Size},
    outline::{DrawSettings, pen::SvgPen},
};

/// The icon as a `data:` URI of an SVG to tint. `codes` are hexadecimal, the
/// first the font has is drawn: Windows 10 lacks some.
#[cfg(windows)]
pub fn image(codes: &str) -> Option<String> {
    static FONT: std::sync::LazyLock<Option<Vec<u8>>> = std::sync::LazyLock::new(|| {
        let fonts = std::path::PathBuf::from(std::env::var_os("SystemRoot")?).join("Fonts");
        ["SegoeIcons.ttf", "segmdl2.ttf"]
            .iter()
            .find_map(|name| std::fs::read(fonts.join(name)).ok())
    });
    draw(FONT.as_ref()?, codes)
}

fn draw(font: &[u8], codes: &str) -> Option<String> {
    let font = FontRef::new(font).ok()?;
    let glyph = codes
        .split_whitespace()
        .filter_map(|code| char::from_u32(u32::from_str_radix(code, 16).ok()?))
        .find_map(|c| font.charmap().map(c).filter(|id| id.to_u32() != 0))?;
    let at = LocationRef::default();
    let mut pen = SvgPen::new();
    font.outline_glyphs()
        .get(glyph)?
        .draw(DrawSettings::unhinted(Size::unscaled(), at), &mut pen)
        .ok()?;
    // They are drawn to fill the line's height, and as wide as it is high.
    let metrics = font.metrics(Size::unscaled(), at);
    let (top, side) = (metrics.ascent, metrics.ascent - metrics.descent);
    let left = (font
        .glyph_metrics(Size::unscaled(), at)
        .advance_width(glyph)?
        - side)
        / 2.0;
    Some(format!(
        "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='{left} 0 {side} {side}'%3E\
         %3Cpath transform='matrix(1 0 0 -1 0 {top})' d='{pen}'/%3E%3C/svg%3E"
    ))
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn draws_the_icons_windows_has() {
        // Every one `src/ui/icon.tsx` asks for.
        let asked = include_str!("../../../src/ui/icon.tsx");
        let list = asked.split_once("const GLYPHS").unwrap().1;
        let list = list.split_once("};").unwrap().0;
        let mut count = 0;
        for codes in list.lines().filter_map(|l| l.split('"').nth(1)) {
            assert!(
                super::image(codes).is_some_and(|i| i.contains(" d='M")),
                "{codes}"
            );
            count += 1;
        }
        assert!(count > 30);
        assert!(super::image("0041 zz").is_none());
    }
}
