//! Fill-in fields (ANG-203): `:user_id` in the SQL of a query tab.
//!
//! Postgres has no named parameters, only `$1`. So each name becomes a number and the values
//! travel beside the SQL, never inside it. A name that is used twice is one parameter: otherwise
//! `SELECT date_trunc(:unit, at) … GROUP BY date_trunc(:unit, at)` would be two different things
//! to the server.
//!
//! What is *not* a field: `::date`, `:=`, anything in a string, a quoted name, a comment or a
//! dollar-quoted body, and the bounds of an array slice (`tags[1:n]`, `tags[:n]`).

use std::error::Error;

use bytes::BytesMut;
use postgres_protocol::escape::escape_literal;
use tokio_postgres::Client;
use tokio_postgres::types::{Format, IsNull, Kind, ToSql, Type};

use crate::db::script;
use crate::error::{AppError, AppErrorPayload, AppResult};
use crate::models::fields::{FieldType, FieldValue, QueryField};

/// Looking up the types waits no longer than this for a table that is locked.
const LOOK_UP_MS: u32 = 500;

/// A `:name` in a text, as positions of characters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Use {
    start: usize,
    end: usize,
    /// Which of the names it is.
    param: usize,
}

/// A statement with `$1` where a `:name` was.
#[derive(Debug, Clone)]
struct Numbered {
    sql: String,
    names: Vec<String>,
    uses: Vec<Use>,
    /// It has a `$1` of its own.
    has_numbers: bool,
}

/// Postgres takes every character above ASCII in a name.
fn starts_name(c: char) -> bool {
    c == '_' || c.is_ascii_alphabetic() || (!c.is_ascii() && !c.is_whitespace())
}

fn in_name(c: char) -> bool {
    starts_name(c) || c.is_ascii_digit()
}

/// Can the `:` at `at` begin a field, seeing what stands before it?
fn may_begin(chars: &[(usize, char)], at: usize) -> bool {
    let before = |back: usize| at.checked_sub(back).map(|i| chars[i].1);
    let ends_value = |c: char| in_name(c) || matches!(c, ')' | ']' | '"' | '\'' | '$');
    match before(1) {
        // `a::b`, `tags[1:n]`, `tags[f(x):n]`.
        Some(c) if c == ':' || ends_value(c) => false,
        // `tags[:n]` is a slice, `ARRAY[:n]` is not.
        Some('[') if before(2).is_some_and(ends_value) => {
            // Read backwards.
            let word: String = chars[..at - 1]
                .iter()
                .rev()
                .map(|&(_, c)| c)
                .take_while(|c| in_name(*c))
                .collect();
            word.eq_ignore_ascii_case("YARRA")
        }
        _ => true,
    }
}

fn number(text: &str) -> Numbered {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = Numbered {
        sql: String::with_capacity(text.len()),
        names: Vec::new(),
        uses: Vec::new(),
        has_numbers: false,
    };
    let mut i = 0;
    while i < chars.len() {
        let (_, c) = chars[i];
        let next = chars.get(i + 1).map(|&(_, c)| c);
        if c == ':' && next.is_some_and(starts_name) && may_begin(&chars, i) {
            let name: String = chars[i + 1..]
                .iter()
                .map(|&(_, c)| c)
                .take_while(|c| in_name(*c))
                .collect();
            let end = i + 1 + name.chars().count();
            let param = out
                .names
                .iter()
                .position(|n| *n == name)
                .unwrap_or_else(|| {
                    out.names.push(name);
                    out.names.len() - 1
                });
            out.sql.push_str(&format!("${}", param + 1));
            out.uses.push(Use {
                start: i,
                end,
                param,
            });
            i = end;
            continue;
        }
        let (end, _) = script::piece_at(&chars, i);
        if c == '$'
            && end == i + 1
            && next.is_some_and(|c| c.is_ascii_digit())
            && (i == 0 || !in_name(chars[i - 1].1))
        {
            out.has_numbers = true;
        }
        out.sql.extend(chars[i..end].iter().map(|&(_, c)| c));
        i = end;
    }
    out
}

/// A value on its way to the server, written as text whatever its type is.
#[derive(Debug, Clone)]
pub struct Value(Option<String>);

impl ToSql for Value {
    fn to_sql(&self, _: &Type, out: &mut BytesMut) -> Result<IsNull, Box<dyn Error + Sync + Send>> {
        Ok(match &self.0 {
            Some(text) => {
                out.extend_from_slice(text.as_bytes());
                IsNull::No
            }
            None => IsNull::Yes,
        })
    }

    fn accepts(_: &Type) -> bool {
        true
    }

    fn encode_format(&self, _: &Type) -> Format {
        Format::Text
    }

    tokio_postgres::types::to_sql_checked!();
}

/// A statement whose fields all have a value.
#[derive(Debug, Clone)]
pub struct Filled {
    numbered: Numbered,
    values: Vec<Value>,
}

/// What was sent when the server refused it, to know what its position is about.
pub enum Sent<'a> {
    /// The statement, after this many characters of our own.
    Statement { after: usize },
    /// The `EXECUTE` of [`Filled::call`].
    Call(&'a Call),
}

/// `EXECUTE name('…', '…')`.
pub struct Call {
    pub sql: String,
    /// The characters each value takes in it.
    places: Vec<std::ops::Range<usize>>,
}

/// Put `values` in the fields of `statement`. `None`: it has no fields.
pub fn fill(statement: &str, values: &[FieldValue]) -> AppResult<Option<Filled>> {
    let numbered = number(statement);
    let Some(first) = numbered.names.first() else {
        return Ok(None);
    };
    if numbered.has_numbers {
        return Err(AppError::Validation(format!(
            "This statement has both $1 and :{first}. Use names for all of them."
        )));
    }
    let values = numbered
        .names
        .iter()
        .map(|name| {
            let Some(found) = values.iter().find(|v| v.name == *name) else {
                return Err(AppError::Validation(format!("Fill in :{name} first.")));
            };
            if found.value.as_ref().is_some_and(|v| v.contains('\0')) {
                return Err(AppError::Validation(format!(
                    "The value of :{name} has a zero byte in it, which Postgres can't store."
                )));
            }
            Ok(Value(found.value.clone()))
        })
        .collect::<AppResult<_>>()?;
    Ok(Some(Filled { numbered, values }))
}

impl Filled {
    /// The statement with `$1`, `$2`, …
    pub fn sql(&self) -> &str {
        &self.numbered.sql
    }

    pub fn values(&self) -> &[Value] {
        &self.values
    }

    pub fn params(&self) -> Vec<&(dyn ToSql + Sync)> {
        self.values
            .iter()
            .map(|v| v as &(dyn ToSql + Sync))
            .collect()
    }

    /// Run the statement that was prepared as `name` with these values. For the simple protocol,
    /// which is the one that sends every result as text.
    pub fn call(&self, name: &str) -> Call {
        let mut sql = format!("EXECUTE {name}(");
        let mut length = sql.chars().count();
        let mut places = Vec::new();
        for (i, Value(value)) in self.values.iter().enumerate() {
            if i > 0 {
                sql.push_str(", ");
                length += 2;
            }
            let written = value
                .as_deref()
                .map_or_else(|| "NULL".to_owned(), escape_literal);
            let end = length + written.chars().count();
            places.push(length..end);
            length = end;
            sql.push_str(&written);
        }
        sql.push(')');
        Call { sql, places }
    }

    /// The server's error in terms of the statement the person wrote: the position is in it, and
    /// a parameter has its name.
    pub fn explain(&self, error: &AppError, sent: &Sent) -> AppErrorPayload {
        let mut payload = AppErrorPayload::from(error);
        let position = payload.position.and_then(|p| usize::try_from(p).ok());
        let refused = match (sent, position) {
            // `EXECUTE` points at the value it can't read.
            (Sent::Call(call), Some(position)) => call
                .places
                .iter()
                .position(|place| place.contains(&position.saturating_sub(1))),
            // The other way says it beside the error.
            _ => error
                .db_error()
                .and_then(|db| db.where_())
                .filter(|said| said.contains("portal"))
                .and_then(|said| said.split("parameter $").nth(1))
                .and_then(|rest| {
                    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
                    digits.parse::<usize>().ok()?.checked_sub(1)
                }),
        };
        payload.position = match (refused, sent, position) {
            (Some(param), ..) => self.first_use(param),
            (None, Sent::Statement { after }, Some(position)) => position
                .checked_sub(*after)
                .filter(|p| *p >= 1)
                .map(|p| self.original(p - 1)),
            _ => None,
        }
        .and_then(|at| u32::try_from(at + 1).ok());
        if let Some(name) = refused.and_then(|param| self.numbered.names.get(param)) {
            payload.message = format!("The value of :{name} is refused: {}", payload.message);
        } else {
            for (i, name) in self.numbered.names.iter().enumerate().rev() {
                payload.message = payload
                    .message
                    .replace(&format!("${}", i + 1), &format!(":{name}"));
            }
            // 42P18: `SELECT … WHERE :day IS NULL`.
            if payload.pg_code.as_deref() == Some("42P18") && payload.hint.is_none() {
                payload.hint = Some("Say what it is, like :day::date.".to_owned());
            }
        }
        payload
    }

    fn first_use(&self, param: usize) -> Option<usize> {
        self.numbered
            .uses
            .iter()
            .find(|u| u.param == param)
            .map(|u| u.start)
    }

    /// Where the character at `sent` of the numbered statement is in the one with names.
    fn original(&self, sent: usize) -> usize {
        // Side by side through both: where we are in the one with names, and in the sent one.
        let (mut named, mut numbered) = (0, 0);
        for u in &self.numbered.uses {
            let gap = u.start - named;
            if sent < numbered + gap {
                break;
            }
            numbered += gap;
            let width = 1 + (u.param + 1).to_string().len();
            if sent < numbered + width {
                return u.start;
            }
            numbered += width;
            named = u.end;
        }
        named + (sent - numbered)
    }
}

/// The fields of `sql` in the order they come, and their types as far as Postgres can tell.
/// Nothing is run: the statements are only prepared, on a connection that is not the tab's, so an
/// open transaction there is not touched.
pub async fn fields_of(client: &Client, sql: &str) -> AppResult<Vec<QueryField>> {
    let mut found: Vec<QueryField> = Vec::new();
    for statement in script::split(sql) {
        let text = &sql[statement.start..statement.end];
        let numbered = number(text);
        if numbered.names.is_empty() {
            continue;
        }
        for (i, name) in numbered.names.iter().enumerate() {
            let uses = numbered.uses.iter().filter(|u| u.param == i).map(|u| {
                let before: usize = text.chars().take(u.start).map(char::len_utf16).sum();
                statement.utf16_start + u32::try_from(before).unwrap_or(u32::MAX)
            });
            match found.iter_mut().find(|f| f.name == *name) {
                Some(field) => field.uses.extend(uses),
                None => found.push(QueryField {
                    name: name.clone(),
                    uses: uses.collect(),
                    field_type: None,
                }),
            }
        }
        for (name, field_type) in numbered.names.iter().zip(types_of(client, &numbered).await) {
            if let Some(field) = found
                .iter_mut()
                .find(|f| f.name == *name && f.field_type.is_none())
            {
                field.field_type = Some(field_type);
            }
        }
    }
    Ok(found)
}

/// Nothing when the server can't prepare it: it is still being written, most of the time.
async fn types_of(client: &Client, numbered: &Numbered) -> Vec<FieldType> {
    let begun = client
        .batch_execute(&format!(
            "BEGIN READ ONLY; SET LOCAL lock_timeout = {LOOK_UP_MS}; \
             SET LOCAL statement_timeout = {LOOK_UP_MS}"
        ))
        .await;
    let mut types = Vec::new();
    if begun.is_ok()
        && let Ok(prepared) = client.prepare(&numbered.sql).await
    {
        types = prepared.params().iter().map(plain).collect();
        let oids: Vec<u32> = types.iter().map(|t| t.type_oid).collect();
        let names = client
            .query_one(
                "SELECT ARRAY(SELECT format_type(t, NULL)
                                FROM unnest($1::oid[]) WITH ORDINALITY u(t, o) ORDER BY o)",
                &[&oids],
            )
            .await;
        if let Ok(row) = names {
            for (field_type, name) in types.iter_mut().zip(row.get::<_, Vec<String>>(0)) {
                field_type.type_name = name;
            }
        }
    }
    let _ = client.batch_execute("ROLLBACK").await;
    types
}

fn plain(found: &Type) -> FieldType {
    match found.kind() {
        Kind::Domain(under) => plain(under),
        kind => FieldType {
            type_oid: found.oid(),
            type_name: found.name().to_owned(),
            choices: match kind {
                Kind::Enum(labels) => labels.clone(),
                _ => Vec::new(),
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(sql: &str) -> Vec<String> {
        number(sql).names
    }

    fn filled(sql: &str, values: &[(&str, Option<&str>)]) -> Filled {
        let values: Vec<FieldValue> = values
            .iter()
            .map(|(name, value)| FieldValue {
                name: (*name).to_owned(),
                value: value.map(str::to_owned),
            })
            .collect();
        fill(sql, &values).unwrap().unwrap()
    }

    #[test]
    fn names_become_numbers_and_the_same_name_the_same_number() {
        let found =
            number("SELECT * FROM t WHERE a=:a AND b > :b_2 AND (c = :a OR :b_2::date < d)");
        assert_eq!(found.names, ["a", "b_2"]);
        assert_eq!(
            found.sql,
            "SELECT * FROM t WHERE a=$1 AND b > $2 AND (c = $1 OR $2::date < d)"
        );
        assert_eq!(names("SELECT :ឈ្មោះ, :Name, :name"), ["ឈ្មោះ", "Name", "name"]);
    }

    #[test]
    fn casts_strings_comments_and_slices_are_not_fields() {
        for sql in [
            "SELECT now()::date, a::text FROM t",
            "SELECT ':text', 'it''s :x', E'\\':x', \":col\"",
            "SELECT 1 -- :note\n",
            "SELECT /* :a /* :b */ :c */ 1",
            "DO $$ BEGIN x := :y; END $$",
            "DO $a$ :y $a$",
            "SELECT tags[1:n], tags[:n], tags[f(1):n], (a)[:n], t.\"x\"[:n]",
            "SELECT 12:30, x := 1, a : b, :1, : name",
        ] {
            assert_eq!(names(sql), Vec::<String>::new(), "{sql}");
            assert_eq!(number(sql).sql, sql);
        }
        assert_eq!(names("SELECT ARRAY[:a, :b], array[:c]"), ["a", "b", "c"]);
        assert_eq!(names("SELECT ':x' || :y || $$:z$$"), ["y"]);
    }

    #[test]
    fn a_value_is_written_so_that_it_stays_a_value() {
        let one = filled(
            "SELECT :a, :b, :c",
            &[
                ("c", None),
                ("a", Some("O'Brien'); DROP TABLE t; --")),
                ("b", Some(r"\'")),
            ],
        );
        let call = one.call("q");
        assert_eq!(
            call.sql,
            r"EXECUTE q('O''Brien''); DROP TABLE t; --',  E'\\''', NULL)"
        );
        // Whatever the value is, it is one string to the server too.
        assert_eq!(script::split(&call.sql).len(), 1);
    }

    #[test]
    fn a_field_without_a_value_is_asked_for() {
        assert!(fill("SELECT 1", &[]).unwrap().is_none());
        let missing = fill("SELECT :a", &[]).unwrap_err();
        assert_eq!(missing.message(), "Fill in :a first.");
        let mixed = fill("SELECT :a, $1", &[]).unwrap_err();
        assert!(mixed.message().contains("both $1 and :a"), "{mixed:?}");
        // `$1` in a string is text.
        let value = FieldValue {
            name: "a".into(),
            value: Some("x".into()),
        };
        assert!(fill("SELECT :a, '$1', $$ $1 $$", std::slice::from_ref(&value)).is_ok());
        let zero = FieldValue {
            value: Some("a\0b".into()),
            ..value
        };
        assert!(fill("SELECT :a", &[zero]).is_err());
    }

    #[test]
    fn a_position_goes_back_to_the_text_with_names() {
        let sql = "SELECT :first, x, :first, :b, y";
        let one = filled(sql, &[("first", None), ("b", None)]);
        for word in ["x", ", y", ":b"] {
            let sent = one
                .sql()
                .find(if word == ":b" { "$2" } else { word })
                .unwrap();
            assert_eq!(one.original(sent), sql.find(word).unwrap(), "{word}");
        }
        assert_eq!(one.original(0), 0);
        // More than nine names: `$10` is longer than `:j`.
        let many = "SELECT :a,:b,:c,:d,:e,:f,:g,:h,:i,:j,:j,:j, z";
        let values: Vec<(String, Option<&str>)> =
            ('a'..='j').map(|c| (c.to_string(), None)).collect();
        let values: Vec<(&str, Option<&str>)> =
            values.iter().map(|(n, v)| (n.as_str(), *v)).collect();
        let many_filled = filled(many, &values);
        assert_eq!(
            many_filled.original(many_filled.sql().find('z').unwrap()),
            many.find('z').unwrap()
        );
    }
}
