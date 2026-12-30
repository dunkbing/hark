//! What the user had on the clipboard, to put it back after a paste.

#[cfg(not(target_os = "macos"))]
pub use elsewhere::Copied;
#[cfg(target_os = "macos")]
pub use mac::Copied;

/// Every kind of data the app it was copied from offers, as it is.
#[cfg(target_os = "macos")]
mod mac {
    use arboard::Clipboard;
    use objc2::{rc::Retained, runtime::ProtocolObject};
    use objc2_app_kit::{NSPasteboard, NSPasteboardItem, NSPasteboardWriting};
    use objc2_foundation::{NSArray, NSData, NSString};

    pub struct Copied(Vec<Vec<(Retained<NSString>, Retained<NSData>)>>);

    impl Copied {
        pub fn read(_: &mut Clipboard) -> Self {
            Self::of(&NSPasteboard::generalPasteboard())
        }

        pub fn restore(self, _: &mut Clipboard) -> Result<(), String> {
            self.put(&NSPasteboard::generalPasteboard())
        }

        fn of(board: &NSPasteboard) -> Self {
            let items = board.pasteboardItems().map(|i| i.to_vec());
            let data = |item: Retained<NSPasteboardItem>| {
                let types = item.types().to_vec().into_iter();
                types
                    .filter_map(|t| Some((t.clone(), item.dataForType(&t)?)))
                    .collect()
            };
            Self(items.unwrap_or_default().into_iter().map(data).collect())
        }

        fn put(self, board: &NSPasteboard) -> Result<(), String> {
            let items: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = self
                .0
                .into_iter()
                .map(|data| {
                    let item = NSPasteboardItem::new();
                    for (kind, data) in data {
                        item.setData_forType(&data, &kind);
                    }
                    ProtocolObject::from_retained(item)
                })
                .collect();
            board.clearContents();
            if items.is_empty() || board.writeObjects(&NSArray::from_retained_slice(&items)) {
                Ok(())
            } else {
                Err("What you had copied could not be put back on the clipboard.".into())
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// On a clipboard of its own, not the user's.
        #[test]
        fn puts_back_every_kind_of_data() {
            let board = NSPasteboard::pasteboardWithUniqueName();
            let kinds = [
                ("public.png", &b"\x89PNG"[..]),
                ("public.utf8-plain-text", b"a caption"),
                ("com.example.own", b"\0\x01"),
            ];
            let kinds = kinds.map(|(k, d)| (NSString::from_str(k), NSData::with_bytes(d)));
            let file = (
                NSString::from_str("public.file-url"),
                NSData::with_bytes(b"file:///tmp/a.pdf"),
            );
            Copied(vec![kinds.to_vec(), vec![file]])
                .put(&board)
                .unwrap();

            let before = Copied::of(&board);
            board.clearContents();
            board.setString_forType(
                &NSString::from_str("dictated"),
                &NSString::from_str("public.utf8-plain-text"),
            );
            before.put(&board).unwrap();

            let items = board.pasteboardItems().unwrap().to_vec();
            assert_eq!(items.len(), 2);
            for (kind, data) in &kinds {
                assert_eq!(items[0].dataForType(kind).as_ref(), Some(data), "{kind}");
            }
            let url = NSString::from_str("public.file-url");
            assert_eq!(
                items[1].stringForType(&url).unwrap().to_string(),
                "file:///tmp/a.pdf"
            );
        }
    }
}

// In tests too, so that it is compiled on macOS.
#[cfg(any(not(target_os = "macos"), test))]
#[cfg_attr(target_os = "macos", allow(dead_code))]
mod elsewhere {
    use arboard::Clipboard;

    use crate::insert::text_error;

    /// What the user had copied: files, else formatted text, else a picture. An
    /// app may offer more kinds than one, but only one can be put back.
    pub enum Copied {
        Files(Vec<std::path::PathBuf>),
        Html(String, Option<String>),
        Text(String),
        Image(arboard::ImageData<'static>),
        Nothing,
    }

    impl Copied {
        pub fn read(clipboard: &mut Clipboard) -> Self {
            let files = clipboard.get().file_list().unwrap_or_default();
            if !files.is_empty() {
                return Self::Files(files);
            }
            let text = clipboard.get_text().ok().filter(|t| !t.is_empty());
            match (clipboard.get().html().ok(), text) {
                (Some(html), Some(text)) if !html.is_empty() => Self::Html(html, Some(text)),
                (_, Some(text)) => Self::Text(text),
                // A picture copied in a browser has its HTML beside it.
                (html, None) => match (clipboard.get_image(), html) {
                    (Ok(image), _) => Self::Image(image),
                    (_, Some(html)) => Self::Html(html, None),
                    _ => Self::Nothing,
                },
            }
        }

        pub fn restore(self, clipboard: &mut Clipboard) -> Result<(), String> {
            match self {
                Self::Files(files) => clipboard.set().file_list(&files),
                Self::Html(html, text) => clipboard.set().html(html, text),
                Self::Text(text) => clipboard.set_text(text),
                Self::Image(image) => clipboard.set_image(image),
                Self::Nothing => Ok(()),
            }
            .map_err(text_error)
        }
    }
}
