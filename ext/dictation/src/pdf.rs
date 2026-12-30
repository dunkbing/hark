//! A note as a PDF: its Markdown set on A4 pages in the system's own fonts,
//! with text that can be selected and searched.

use std::{collections::HashMap, ops::Range, path::Path};

use krilla::{
    Document,
    color::rgb,
    geom::Point,
    metadata::Metadata,
    num::NormalizedF32,
    page::PageSettings,
    paint::Fill,
    surface::Surface,
    text::{Font, GlyphId, KrillaGlyph, Tag},
};
use parley::{
    Alignment, FontContext, Layout, LayoutContext,
    layout::Line,
    style::{FontStyle, FontWeight, GenericFamily, LineHeight, StyleProperty},
};
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag as Start, TagEnd};

/// A4, in points.
const PAGE: (f32, f32) = (595.0, 842.0);
const MARGIN: f32 = 64.0;
const WIDTH: f32 = PAGE.0 - 2.0 * MARGIN;
const BOTTOM: f32 = PAGE.1 - MARGIN;
const BODY: f32 = 10.5;
/// How far each level of a list goes in.
const INDENT: f32 = 16.0;
/// What a heading needs under it on the same page: two lines of text.
const KEEP: f32 = 36.0;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Ink {
    #[default]
    Text,
    Faint,
}

impl Ink {
    fn fill(self) -> Fill {
        let color = match self {
            Self::Text => rgb::Color::new(24, 28, 26),
            Self::Faint => rgb::Color::new(110, 118, 114),
        };
        Fill {
            paint: color.into(),
            opacity: NormalizedF32::ONE,
            rule: Default::default(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Look {
    Bold,
    Italic,
    Code,
    Struck,
}

/// A paragraph, heading, list item, table row or code block.
#[derive(Debug, Default, PartialEq)]
struct Block {
    text: String,
    looks: Vec<(Range<usize>, Look)>,
    /// 1 for the title to 6; 0 for text.
    heading: u8,
    /// How deep in lists.
    depth: usize,
    /// The bullet or number before it.
    marker: Option<String>,
    faint: bool,
    /// Follows the block before it closely, as list items do.
    tight: bool,
}

/// Writes `markdown` to `path`; `language` chooses among the forms a
/// character has in different languages.
pub fn write(path: &Path, title: &str, markdown: &str, language: &str) -> Result<(), String> {
    let bytes = render(title, markdown, language)?;
    std::fs::write(path, bytes).map_err(|e| format!("The PDF could not be saved: {e}"))
}

fn blocks(markdown: &str) -> Vec<Block> {
    let mut out: Vec<Block> = Vec::new();
    let mut now = Block::default();
    let mut open: Vec<(usize, Look)> = Vec::new();
    // The next number of each open list; `None` for bullets.
    let mut lists: Vec<Option<u64>> = Vec::new();
    let mut quotes = 0usize;

    fn end(now: &mut Block, out: &mut Vec<Block>) {
        let block = std::mem::take(now);
        if !block.text.trim().is_empty() {
            out.push(block);
        }
    }
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH;
    for event in Parser::new_ext(markdown, options) {
        match event {
            Event::Start(tag) => match tag {
                Start::Heading { level, .. } => {
                    now.heading = match level {
                        HeadingLevel::H1 => 1,
                        HeadingLevel::H2 => 2,
                        _ => 3,
                    }
                }
                Start::BlockQuote(_) => quotes += 1,
                Start::CodeBlock(_) => open.push((0, Look::Code)),
                Start::List(first) => {
                    end(&mut now, &mut out);
                    lists.push(first);
                }
                Start::Item => {
                    now.marker = Some(match lists.last_mut() {
                        Some(Some(n)) => {
                            *n += 1;
                            format!("{}.", *n - 1)
                        }
                        _ => "•".into(),
                    });
                    now.tight =
                        !matches!(out.last(), Some(b) if b.marker.is_none() && b.depth == 0);
                }
                Start::TableHead => open.push((0, Look::Bold)),
                Start::TableRow => now.tight = true,
                Start::TableCell if !now.text.is_empty() => now.text.push_str("  |  "),
                Start::Strong => open.push((now.text.len(), Look::Bold)),
                Start::Emphasis => open.push((now.text.len(), Look::Italic)),
                Start::Strikethrough => open.push((now.text.len(), Look::Struck)),
                _ => {}
            },
            Event::End(tag) => {
                match tag {
                    TagEnd::Strong
                    | TagEnd::Emphasis
                    | TagEnd::Strikethrough
                    | TagEnd::CodeBlock
                    | TagEnd::TableHead => {
                        if let Some((from, look)) = open.pop() {
                            now.looks.push((from..now.text.len(), look));
                        }
                    }
                    TagEnd::BlockQuote(_) => quotes = quotes.saturating_sub(1),
                    _ => {}
                }
                if matches!(
                    tag,
                    TagEnd::Paragraph
                        | TagEnd::Heading(_)
                        | TagEnd::CodeBlock
                        | TagEnd::Item
                        | TagEnd::TableHead
                        | TagEnd::TableRow
                ) {
                    now.depth = lists.len() + quotes;
                    now.faint |= quotes > 0;
                    end(&mut now, &mut out);
                }
                if matches!(tag, TagEnd::List(_)) {
                    lists.pop();
                }
            }
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                now.text.push_str(&text)
            }
            Event::Code(code) => {
                let from = now.text.len();
                now.text.push_str(&code);
                now.looks.push((from..now.text.len(), Look::Code));
            }
            // The user's own line breaks mean something in notes.
            Event::SoftBreak | Event::HardBreak => now.text.push('\n'),
            _ => {}
        }
        // A list inside an item ends the item's own text.
        now.depth = lists.len() + quotes;
    }
    end(&mut now, &mut out);
    for block in &mut out {
        let kept = block.text.trim_end().len();
        block.text.truncate(kept);
        for (range, _) in &mut block.looks {
            range.end = range.end.min(kept);
            range.start = range.start.min(range.end);
        }
    }
    out
}

struct Setter<'a> {
    fonts: FontContext,
    layouts: LayoutContext<Ink>,
    language: &'a str,
}

impl Setter<'_> {
    fn set(&mut self, block: &Block, width: f32) -> Layout<Ink> {
        let size = match block.heading {
            0 => BODY,
            1 => 20.0,
            2 => 13.5,
            _ => 11.5,
        };
        let mut builder = self
            .layouts
            .ranged_builder(&mut self.fonts, &block.text, 1.0, false);
        builder.push_default(GenericFamily::SansSerif);
        builder.push_default(StyleProperty::FontSize(size));
        builder.push_default(StyleProperty::LineHeight(LineHeight::FontSizeRelative(
            if block.heading == 0 { 1.5 } else { 1.25 },
        )));
        builder.push_default(StyleProperty::Locale(self.language.parse().ok()));
        if block.faint {
            builder.push_default(StyleProperty::Brush(Ink::Faint));
        }
        if block.heading > 0 {
            builder.push_default(StyleProperty::FontWeight(FontWeight::SEMI_BOLD));
        }
        for (range, look) in &block.looks {
            let style = match look {
                Look::Bold => StyleProperty::FontWeight(FontWeight::BOLD),
                Look::Italic => StyleProperty::FontStyle(FontStyle::Italic),
                Look::Code => GenericFamily::Monospace.into(),
                Look::Struck => StyleProperty::Brush(Ink::Faint),
            };
            builder.push(style, range.clone());
        }
        let mut layout = builder.build(&block.text);
        layout.set_alignment(Alignment::Start, Default::default());
        layout.break_all_lines(Some(width));
        layout
    }
}

/// A line's place on a page: which block (or its marker), which line of it.
struct Placed {
    block: usize,
    line: usize,
    marker: bool,
    x: f32,
    /// Where the block's own top would be.
    top: f32,
}

fn render(title: &str, markdown: &str, language: &str) -> Result<Vec<u8>, String> {
    let mut setter = Setter {
        fonts: FontContext::default(),
        layouts: LayoutContext::new(),
        language,
    };
    let blocks = blocks(markdown);
    let mut set = Vec::new();
    for block in &blocks {
        let indent = INDENT * block.depth.min(8) as f32;
        let marker = block.marker.as_ref().map(|marker| Block {
            text: marker.clone(),
            ..Default::default()
        });
        let laid = marker.as_ref().map(|m| setter.set(m, WIDTH));
        set.push((indent, setter.set(block, WIDTH - indent), marker, laid));
    }

    let mut pages: Vec<Vec<Placed>> = vec![Vec::new()];
    let mut y = MARGIN;
    for (i, (block, (indent, layout, _, marker))) in blocks.iter().zip(&set).enumerate() {
        if y > MARGIN {
            y += match (block.heading, block.tight) {
                (0, true) => 2.0,
                (0, false) => 8.0,
                _ => 18.0,
            };
        }
        if block.heading > 0 && y + layout.height() + KEEP > BOTTOM {
            pages.push(Vec::new());
            y = MARGIN;
        }
        for (n, line) in layout.lines().enumerate() {
            let metrics = line.metrics();
            let (top, height) = (metrics.block_min_coord, metrics.line_height);
            if y + height > BOTTOM && y > MARGIN {
                pages.push(Vec::new());
                y = MARGIN;
            }
            let page = pages.last_mut().expect("starts with one");
            // Text from right to left has its indent at the right.
            let rtl = layout.is_rtl();
            if let (0, Some(marker)) = (n, marker) {
                page.push(Placed {
                    block: i,
                    line: 0,
                    marker: true,
                    x: if rtl {
                        WIDTH - indent + INDENT - marker.width()
                    } else {
                        indent - INDENT
                    } + MARGIN,
                    top: y,
                });
            }
            page.push(Placed {
                block: i,
                line: n,
                marker: false,
                x: MARGIN + if rtl { 0.0 } else { *indent },
                top: y - top,
            });
            y += height;
        }
    }

    let mut document = Document::new();
    document.set_metadata(
        Metadata::new()
            .title(title.to_owned())
            .creator("TinyScribe".into()),
    );
    let mut fonts = Fonts::new();
    let count = pages.len();
    for (number, placed) in pages.iter().enumerate() {
        let settings = PageSettings::from_wh(PAGE.0, PAGE.1).expect("a page has a size");
        let mut page = document.start_page_with(settings);
        let mut surface = page.surface();
        for at in placed {
            let (_, layout, marker, laid) = &set[at.block];
            let (text, layout) = match (at.marker, marker, laid) {
                (true, Some(marker), Some(laid)) => (&marker.text, laid),
                _ => (&blocks[at.block].text, layout),
            };
            if let Some(line) = layout.get(at.line) {
                draw(&mut surface, &mut fonts, &line, text, at.x, at.top);
            }
        }
        if count > 1 {
            let footer = Block {
                text: format!("{} / {count}", number + 1),
                faint: true,
                ..Default::default()
            };
            let layout = setter.set(&footer, WIDTH);
            let x = PAGE.0 - MARGIN - layout.width();
            for line in layout.lines() {
                let top = BOTTOM + 20.0;
                draw(&mut surface, &mut fonts, &line, &footer.text, x, top);
            }
        }
        surface.finish();
        page.finish();
    }
    document
        .finish()
        .map_err(|e| format!("The PDF could not be made: {e:?}"))
}

/// The document's fonts, by file, face and variation.
type Fonts = HashMap<(u64, u32, Vec<([u8; 4], u32)>), Option<Font>>;

fn draw(
    surface: &mut Surface<'_>,
    fonts: &mut Fonts,
    line: &Line<'_, Ink>,
    text: &str,
    x: f32,
    top: f32,
) {
    let y = top + line.metrics().baseline;
    let mut x = x + line.metrics().offset;
    for run in line.runs() {
        let size = run.font_size();
        let face = run.font();
        let axes: Vec<([u8; 4], f32)> = run
            .synthesis()
            .variation_settings()
            .map(|(tag, value)| (tag.to_bytes(), value))
            .collect();
        let key = axes.iter().map(|(t, v)| (*t, v.to_bits())).collect();
        let font = fonts
            .entry((face.data.id(), face.index, key))
            .or_insert_with(|| {
                let axes: Vec<_> = axes.iter().map(|(t, v)| (Tag::new(t), *v)).collect();
                let (data, _) = face.data.clone().into_raw_parts();
                Font::new_variable(data.into(), face.index, &axes)
            })
            .clone();
        // Glyphs of one colour go out together.
        let mut ink = None;
        let (mut from, mut glyphs) = (x, Vec::<KrillaGlyph>::new());
        let mut flush = |ink: Option<Ink>, from: f32, glyphs: &mut Vec<KrillaGlyph>| {
            if let (Some(ink), Some(font), false) = (ink, &font, glyphs.is_empty()) {
                surface.set_fill(Some(ink.fill()));
                let at = Point::from_xy(from, y);
                surface.draw_glyphs(at, glyphs, font.clone(), text, size, false);
            }
            glyphs.clear();
        };
        for cluster in run.visual_clusters() {
            if cluster.is_ligature_continuation() {
                if let Some(glyph) = glyphs.last_mut() {
                    glyph.text_range.end = glyph.text_range.end.max(cluster.text_range().end);
                }
                continue;
            }
            for glyph in cluster.glyphs() {
                if ink != Some(cluster.style().brush) {
                    flush(ink, from, &mut glyphs);
                    (ink, from) = (Some(cluster.style().brush), x);
                }
                glyphs.push(KrillaGlyph::new(
                    GlyphId::new(glyph.id),
                    glyph.advance / size,
                    glyph.x / size,
                    glyph.y / size,
                    0.0,
                    cluster.text_range(),
                    None,
                ));
                x += glyph.advance;
            }
        }
        flush(ink, from, &mut glyphs);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_blocks_of_a_note() {
        let all = blocks("# Title\n\nSome **bold** text\nnext line\n\n- one\n- two\n  1. deep\n");
        let texts: Vec<_> = all
            .iter()
            .map(|b| (b.text.as_str(), b.heading, b.depth, b.marker.as_deref()))
            .collect();
        assert_eq!(
            texts,
            [
                ("Title", 1, 0, None),
                ("Some bold text\nnext line", 0, 0, None),
                ("one", 0, 1, Some("•")),
                ("two", 0, 1, Some("•")),
                ("deep", 0, 2, Some("1.")),
            ]
        );
        assert_eq!(all[1].looks, [(5..9, Look::Bold)]);
    }

    #[test]
    fn a_long_note_takes_several_pages() {
        let pages = |markdown: &str| {
            let pdf = render("Note", markdown, "en").unwrap();
            assert!(pdf.starts_with(b"%PDF"));
            String::from_utf8_lossy(&pdf)
                .matches("/Type /Page\n")
                .count()
                + String::from_utf8_lossy(&pdf).matches("/Type/Page/").count()
        };
        let long = "A sentence that was said in a meeting. ".repeat(40) + "\n\n";
        assert!(pages(&long.repeat(12)) > pages("Short."));
    }

    #[test]
    fn writes_any_script_and_an_empty_note() {
        for text in [
            "",
            "Xin chào, مرحبا بالعالم, 你好, हैलो 👋",
            "| a | b |\n|---|---|\n| 1 | 2 |",
        ] {
            assert!(render("Note", text, "vi").unwrap().starts_with(b"%PDF"));
        }
    }

    /// Writes `$TINYSCRIBE_MARKDOWN` as `$TINYSCRIBE_PDF`, to look at.
    #[test]
    #[ignore = "writes a file to look at"]
    fn writes_a_file() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
        let markdown = std::fs::read_to_string(var("TINYSCRIBE_MARKDOWN")).unwrap();
        write(var("TINYSCRIBE_PDF").as_ref(), "Sample", &markdown, "en").unwrap();
    }
}
