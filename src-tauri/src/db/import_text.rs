//! The text of a file as UTF-8, whatever it was saved as, and a guess at how a CSV file is
//! written (ANG-221).

use std::io::{self, Read};

use crate::models::import::{ImportGuess, TextEncoding};

/// Windows-1252 for the bytes 0x80 to 0x9F; the rest of it is the same as Unicode. The five
/// bytes it leaves open stay control characters, as every browser reads them.
const WINDOWS_1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž', '\u{8F}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}', 'ž', 'Ÿ',
];

/// Reads a file that is not UTF-8 as if it were.
pub struct AsUtf8<R> {
    inner: R,
    encoding: TextEncoding,
    /// UTF-16 with the high byte first.
    big_endian: bool,
    started: bool,
    /// Bytes of a character that is not complete yet.
    rest: Vec<u8>,
    ready: Vec<u8>,
    at: usize,
}

impl<R: Read> AsUtf8<R> {
    pub fn new(inner: R, encoding: TextEncoding) -> Self {
        Self {
            inner,
            encoding,
            big_endian: false,
            started: false,
            rest: Vec::new(),
            ready: Vec::new(),
            at: 0,
        }
    }

    /// Decode what is in `rest`. `last`: no more bytes come.
    fn decode(&mut self, last: bool) {
        self.ready.clear();
        self.at = 0;
        let mut text = String::with_capacity(self.rest.len() * 2);
        if self.encoding == TextEncoding::Windows1252 {
            text.extend(self.rest.drain(..).map(|b| match b {
                0x80..=0x9F => WINDOWS_1252[usize::from(b - 0x80)],
                _ => char::from(b),
            }));
        } else {
            if !self.started {
                self.big_endian = is_big_endian(&self.rest);
                if matches!(self.rest.get(..2), Some([0xFF, 0xFE] | [0xFE, 0xFF])) {
                    self.rest.drain(..2);
                }
            }
            let unit = |b: &[u8; 2]| {
                if self.big_endian {
                    u16::from_be_bytes(*b)
                } else {
                    u16::from_le_bytes(*b)
                }
            };
            let mut units: Vec<u16> = self.rest.as_chunks().0.iter().map(unit).collect();
            let mut used = units.len() * 2;
            // Half of a pair: the other half is in the next piece.
            if !last && units.last().is_some_and(|u| (0xD800..0xDC00).contains(u)) {
                units.pop();
                used -= 2;
            }
            self.rest.drain(..used);
            if last && !self.rest.is_empty() {
                self.rest.clear();
                units.push(0xFFFD);
            }
            text.extend(
                char::decode_utf16(units).map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER)),
            );
        }
        self.started = true;
        self.ready = text.into_bytes();
    }
}

impl<R: Read> Read for AsUtf8<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.encoding == TextEncoding::Utf8 {
            return self.inner.read(buf);
        }
        while self.at >= self.ready.len() {
            let mut piece = [0u8; 16 * 1024];
            let n = self.inner.read(&mut piece)?;
            self.rest.extend_from_slice(&piece[..n]);
            // The order of the bytes is told by the first two.
            if n > 0 && !self.started && self.rest.len() < 2 {
                continue;
            }
            self.decode(n == 0);
            if n == 0 && self.ready.is_empty() {
                return Ok(0);
            }
        }
        let n = buf.len().min(self.ready.len() - self.at);
        buf[..n].copy_from_slice(&self.ready[self.at..self.at + n]);
        self.at += n;
        Ok(n)
    }
}

/// By its byte order mark, else by where the zeros are: Latin letters have one in each pair.
fn is_big_endian(bytes: &[u8]) -> bool {
    match bytes.get(..2) {
        Some([0xFE, 0xFF]) => true,
        Some([0xFF, 0xFE]) => false,
        _ => {
            let zeros = |from: usize| bytes.iter().skip(from).step_by(2).filter(|b| **b == 0);
            zeros(0).count() > zeros(1).count()
        }
    }
}

fn guess_encoding(start: &[u8]) -> TextEncoding {
    if matches!(start.get(..2), Some([0xFF, 0xFE] | [0xFE, 0xFF])) {
        return TextEncoding::Utf16;
    }
    let zeros = start.iter().filter(|b| **b == 0).count();
    if start.len() >= 4 && zeros * 4 > start.len() {
        return TextEncoding::Utf16;
    }
    match std::str::from_utf8(start) {
        Ok(_) => TextEncoding::Utf8,
        // Only the last character is cut off.
        Err(e) if e.error_len().is_none() => TextEncoding::Utf8,
        Err(_) => TextEncoding::Windows1252,
    }
}

/// The separator that gives the most records the same number of columns, and more than one.
fn guess_delimiter(text: &str) -> Option<char> {
    // The last line may be cut off.
    let whole = text.rfind('\n').map_or(text, |end| &text[..=end]);
    [',', ';', '|', '\t']
        .into_iter()
        .filter_map(|delimiter| {
            let mut csv = csv::ReaderBuilder::new()
                .delimiter(delimiter as u8)
                .has_headers(false)
                .flexible(true)
                .from_reader(whole.as_bytes());
            let widths: Vec<usize> = csv
                .records()
                .take(100)
                .map_while(Result::ok)
                .map(|r| r.len())
                .collect();
            let width = *widths.first()?;
            let same = widths.iter().filter(|w| **w == width).count();
            // In tenths, so that a stray comma in a text doesn't decide it.
            (width > 1).then_some((same * 10 / widths.len(), width, delimiter))
        })
        // Of equals the last, which is the rarest in ordinary text.
        .max_by_key(|(same, width, _)| (*same, *width))
        .map(|(_, _, delimiter)| delimiter)
}

/// How the file seems to be written, from its first part.
pub fn guess(start: &[u8]) -> ImportGuess {
    let encoding = guess_encoding(start);
    let mut text = Vec::new();
    let mut reader = AsUtf8::new(start, encoding);
    // Reading from memory doesn't fail.
    let _ = reader.read_to_end(&mut text);
    let text = String::from_utf8_lossy(&text);
    ImportGuess {
        encoding,
        delimiter: guess_delimiter(text.trim_start_matches('\u{FEFF}')).map(String::from),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One byte at a time: every character is cut somewhere.
    struct Slow<'a>(&'a [u8]);
    impl Read for Slow<'_> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            let Some((first, rest)) = self.0.split_first() else {
                return Ok(0);
            };
            buf[0] = *first;
            self.0 = rest;
            Ok(1)
        }
    }

    fn decoded(bytes: &[u8], encoding: TextEncoding) -> String {
        let mut text = String::new();
        AsUtf8::new(Slow(bytes), encoding)
            .read_to_string(&mut text)
            .unwrap();
        text
    }

    fn utf16(text: &str, big: bool) -> Vec<u8> {
        text.encode_utf16()
            .flat_map(|u| {
                if big {
                    u.to_be_bytes()
                } else {
                    u.to_le_bytes()
                }
            })
            .collect()
    }

    #[test]
    fn utf_16_is_read_in_both_orders_with_and_without_a_mark() {
        let text = "id,name\n1,ខ្មែរ 🙏\n";
        for big in [false, true] {
            assert_eq!(decoded(&utf16(text, big), TextEncoding::Utf16), text);
            let marked = utf16(&format!("\u{FEFF}{text}"), big);
            assert_eq!(decoded(&marked, TextEncoding::Utf16), text);
            assert_eq!(guess(&marked).encoding, TextEncoding::Utf16);
            assert_eq!(
                guess(&utf16("id,name\n1,Bob\n", big)).encoding,
                TextEncoding::Utf16
            );
        }
        // Half a character at the end is shown as one that can't be read.
        assert_eq!(decoded(&[b'a', 0, b'b'], TextEncoding::Utf16), "a\u{FFFD}");
    }

    #[test]
    fn windows_1252_has_its_own_quotes_and_euro() {
        let bytes = b"caf\xE9;\x80 5;\x93x\x94";
        assert_eq!(decoded(bytes, TextEncoding::Windows1252), "café;€ 5;“x”");
        assert_eq!(guess(bytes).encoding, TextEncoding::Windows1252);
    }

    #[test]
    fn utf_8_cut_in_a_character_is_still_utf_8() {
        assert_eq!(guess(&"a,é".as_bytes()[..3]).encoding, TextEncoding::Utf8);
        assert_eq!(guess(b"").encoding, TextEncoding::Utf8);
    }

    #[test]
    fn the_separator_is_the_one_that_makes_columns() {
        let of = |text: &str| guess(text.as_bytes()).delimiter;
        assert_eq!(of("id;name\n1;\"a;b\"\n2;c, d\n").as_deref(), Some(";"));
        assert_eq!(of("id,name\n1,x\n2,y\n").as_deref(), Some(","));
        assert_eq!(of("id\tname, full\n1\tx, y\n").as_deref(), Some("\t"));
        assert_eq!(of("a|b\n1|2\n").as_deref(), Some("|"));
        // Decimal commas in every row but the first.
        assert_eq!(of("id;total\n1;12,50\n2;7,25\n").as_deref(), Some(";"));
        assert_eq!(of("name\nBob\n"), None);
    }
}
