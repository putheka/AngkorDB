//! What people paste to say where a database is: a URL, a `psql` command, or the line of an env
//! file. No message here repeats what was pasted: it may hold a password.

use crate::db::url;
use crate::error::{AppError, AppResult};
use crate::models::connection::{ParsedConnectionUrl, SslMode};

/// Options of `psql` that are followed by a value we have no use for.
const OTHER_VALUES: &str = "cfvPFRTLo";
const OTHER_LONG_VALUES: [&str; 10] = [
    "command",
    "file",
    "set",
    "variable",
    "pset",
    "field-separator",
    "record-separator",
    "table-attr",
    "log-file",
    "output",
];

fn invalid(message: &str) -> AppError {
    AppError::Validation(message.into())
}

fn is_postgres_url(text: &str) -> bool {
    let start = text.get(..13).unwrap_or(text).to_ascii_lowercase();
    start.starts_with("postgres://") || start.starts_with("postgresql://")
}

/// `NAME=value`, when `NAME` can be the name of a variable.
fn assignment(word: &str) -> Option<(&str, &str)> {
    let (name, value) = word.split_once('=')?;
    let ok = !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    ok.then_some((name, value))
}

/// Where the database is. Like `psql`, whoever is signed in to the computer (`os_user`) is the
/// user when nothing says otherwise.
pub fn parse_connection_text(input: &str, os_user: &str) -> AppResult<ParsedConnectionUrl> {
    let text = input.trim();
    let text = text.strip_prefix("$ ").unwrap_or(text).trim_start();
    if text.is_empty() {
        return Err(invalid(
            "Paste a connection URL, a psql command or a DATABASE_URL line.",
        ));
    }
    if is_postgres_url(text) {
        return url::parse_connection_url(text).map(|p| with_user(p, os_user));
    }
    if let Some(found) = parse_psql(text, os_user)? {
        return Ok(found);
    }
    if let Some(value) = env_url(text) {
        return url::parse_connection_url(&value).map(|p| with_user(p, os_user));
    }
    if text.contains("://") {
        return Err(invalid(
            "The URL must start with postgres:// or postgresql://",
        ));
    }
    Err(invalid(
        "This is not a connection URL, a psql command or a DATABASE_URL line.",
    ))
}

fn with_user(mut parsed: ParsedConnectionUrl, os_user: &str) -> ParsedConnectionUrl {
    if parsed.user.is_empty() {
        parsed.user = os_user.to_owned();
        if parsed.database.is_empty() {
            parsed.database = os_user.to_owned();
        }
        parsed.name = url::display_name(&parsed.database, &parsed.host);
    }
    parsed
}

/// The first line of an env file whose value is a PostgreSQL URL.
fn env_url(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let line = line.trim();
        let line = line.strip_prefix("export ").unwrap_or(line).trim_start();
        let (name, value) = line.split_once('=')?;
        assignment(&format!("{}=", name.trim()))?;
        let value = value.trim();
        let value = match value.chars().next()? {
            quote @ ('"' | '\'' | '`') => value[1..].split(quote).next()?,
            // Without quotes the value ends at a space: what follows is a comment.
            _ => value.split_whitespace().next()?,
        };
        is_postgres_url(value).then(|| value.to_owned())
    })
}

/// Split a command into words the way a shell does, without expanding anything.
fn shell_words(text: &str) -> AppResult<Vec<String>> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match c {
            '\'' | '"' => {
                let into = word.get_or_insert_default();
                loop {
                    match chars.next() {
                        None => return Err(invalid("A quote in the command is not closed.")),
                        Some(end) if end == c => break,
                        Some('\\') if c == '"' => into.extend(chars.next()),
                        Some(other) => into.push(other),
                    }
                }
            }
            '\\' => match chars.next() {
                // A command continued on the next line.
                Some('\n') | None => {}
                Some(other) => word.get_or_insert_default().push(other),
            },
            c if c.is_whitespace() => words.extend(word.take()),
            c => word.get_or_insert_default().push(c),
        }
    }
    words.extend(word);
    Ok(words)
}

#[derive(Default)]
struct Target {
    host: Option<String>,
    port: Option<String>,
    user: Option<String>,
    password: Option<String>,
    database: Option<String>,
    ssl_mode: Option<String>,
}

impl Target {
    /// A setting by its libpq name; ones we have no field for are ignored.
    fn set(&mut self, key: &str, value: String) {
        let field = match key {
            "host" | "hostaddr" => &mut self.host,
            "port" => &mut self.port,
            "user" => &mut self.user,
            "password" => &mut self.password,
            "dbname" => &mut self.database,
            "sslmode" => &mut self.ssl_mode,
            _ => return,
        };
        *field = Some(value);
    }
}

/// `None` when the text is not a `psql` command.
fn parse_psql(text: &str, os_user: &str) -> AppResult<Option<ParsedConnectionUrl>> {
    // Decided before the quotes are read: other text may well have an odd one.
    if !text
        .split_whitespace()
        .any(|w| w == "psql" || w.ends_with("/psql"))
    {
        return Ok(None);
    }
    let words = shell_words(text)?;
    let mut words = words.into_iter().peekable();
    let mut target = Target::default();
    while let Some((name, value)) = words.peek().and_then(|w| assignment(w)) {
        let key = match name {
            "PGHOST" => "host",
            "PGPORT" => "port",
            "PGUSER" => "user",
            "PGPASSWORD" => "password",
            "PGDATABASE" => "dbname",
            "PGSSLMODE" => "sslmode",
            _ => "",
        };
        target.set(key, value.to_owned());
        words.next();
    }
    if !words
        .next()
        .is_some_and(|w| w == "psql" || w.ends_with("/psql"))
    {
        return Ok(None);
    }

    let mut named_database = None;
    let mut others = Vec::new();
    while let Some(word) = words.next() {
        if matches!(word.as_str(), "|" | "<" | ">" | ">>" | ";" | "&&" | "||") {
            break;
        }
        if let Some(long) = word.strip_prefix("--") {
            let (name, inline) = match long.split_once('=') {
                Some((name, value)) => (name, Some(value.to_owned())),
                None => (long, None),
            };
            let key = match name {
                "host" | "port" | "dbname" => name,
                "username" => "user",
                other if OTHER_LONG_VALUES.contains(&other) => "",
                _ => continue,
            };
            let Some(value) = inline.or_else(|| words.next()) else {
                return Err(invalid("The last option of the command has no value."));
            };
            if key == "dbname" {
                named_database = Some(value);
            } else {
                target.set(key, value);
            }
        } else if let Some(short) = word.strip_prefix('-').filter(|s| !s.is_empty()) {
            for (i, letter) in short.char_indices() {
                let key = match letter {
                    'h' => "host",
                    'p' => "port",
                    'U' => "user",
                    'd' => "dbname",
                    other if OTHER_VALUES.contains(other) => "",
                    _ => continue,
                };
                let rest = &short[i + letter.len_utf8()..];
                let value = if rest.is_empty() {
                    words.next()
                } else {
                    Some(rest.to_owned())
                };
                let Some(value) = value else {
                    return Err(invalid("The last option of the command has no value."));
                };
                if key == "dbname" {
                    named_database = Some(value);
                } else {
                    target.set(key, value);
                }
                break;
            }
        } else {
            others.push(word);
        }
    }
    // `psql [database [user]]`; with `-d` the first word is the user.
    let mut others = others.into_iter();
    let database = named_database.or_else(|| others.next());
    if let Some(user) = others.next() {
        target.user = Some(user);
    }

    match database {
        Some(value) if is_postgres_url(&value) => {
            let mut parsed = url::parse_connection_url(&value)?;
            if parsed.user.is_empty() {
                let database_given = !parsed.database.is_empty();
                parsed.user = target.user.unwrap_or_else(|| os_user.to_owned());
                if !database_given {
                    parsed.database = parsed.user.clone();
                }
                parsed.name = url::display_name(&parsed.database, &parsed.host);
            }
            parsed.password = parsed.password.or(target.password);
            // Never weaker than what was asked for next to the URL.
            if let Some(mode) = target.ssl_mode
                && !url::names_ssl_mode(&value)
            {
                parsed.ssl_mode = url::parse_ssl_mode(&mode)?;
            }
            return Ok(Some(parsed));
        }
        Some(value) if value.contains('=') => {
            // `host=… user=…`: quotes work as in a shell.
            for word in shell_words(&value)? {
                if let Some((key, value)) = word.split_once('=') {
                    target.set(key, value.to_owned());
                }
            }
        }
        Some(value) => target.database = Some(value),
        None => {}
    }

    let host = target.host.unwrap_or_else(|| "localhost".into());
    let user = target.user.unwrap_or_else(|| os_user.to_owned());
    let database = target.database.unwrap_or_else(|| user.clone());
    Ok(Some(ParsedConnectionUrl {
        name: url::display_name(&database, &host),
        port: match target.port {
            Some(port) => port
                .parse()
                .map_err(|_| invalid("The port in the command is not a number up to 65535."))?,
            None => url::DEFAULT_PORT,
        },
        ssl_mode: match target.ssl_mode {
            Some(mode) => url::parse_ssl_mode(&mode)?,
            None => SslMode::default(),
        },
        host,
        user,
        password: target.password.filter(|p| !p.is_empty()),
        database,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `user:password@host:port/database sslmode`
    fn read(text: &str) -> String {
        let p = parse_connection_text(text, "me").unwrap_or_else(|e| panic!("{text}: {e}"));
        let password = p.password.map(|p| format!(":{p}")).unwrap_or_default();
        format!(
            "{}{password}@{}:{}/{} {:?}",
            p.user, p.host, p.port, p.database, p.ssl_mode
        )
    }

    #[test]
    fn reads_a_url_as_before() {
        assert_eq!(
            read("$ postgres://alice:s3@db.example.com:6543/shop?sslmode=require\n"),
            "alice:s3@db.example.com:6543/shop Require"
        );
        assert_eq!(read("postgres://localhost"), "me@localhost:5432/me Prefer");
        assert_eq!(
            read("postgres://localhost/shop"),
            "me@localhost:5432/shop Prefer"
        );
    }

    #[test]
    fn reads_the_line_of_an_env_file() {
        for text in [
            "DATABASE_URL=postgres://u:p@h/d",
            "DATABASE_URL=\"postgres://u:p@h/d\"",
            "export DATABASE_URL='postgres://u:p@h/d'",
            "  DB_URL = postgres://u:p@h/d  # the main one",
            "# Database\nNODE_ENV=production\nREDIS_URL=redis://r\nDATABASE_URL=postgres://u:p@h/d\nX=1",
        ] {
            assert_eq!(read(text), "u:p@h:5432/d Prefer", "{text}");
        }
    }

    #[test]
    fn reads_a_psql_command() {
        for (text, expected) in [
            ("psql", "me@localhost:5432/me Prefer"),
            ("psql shop", "me@localhost:5432/shop Prefer"),
            ("psql shop alice", "alice@localhost:5432/shop Prefer"),
            ("psql -d shop alice", "alice@localhost:5432/shop Prefer"),
            (
                "psql -h db.example.com -p 6543 -U alice -d shop",
                "alice@db.example.com:6543/shop Prefer",
            ),
            (
                "psql -hdb.example.com -p6543 -Ualice shop",
                "alice@db.example.com:6543/shop Prefer",
            ),
            (
                "PGPASSWORD='a b' PGSSLMODE=require /opt/bin/psql --host=h --username alice --dbname=shop",
                "alice:a b@h:5432/shop Require",
            ),
            (
                "psql \\\n  -h h \\\n  -XAt -c 'select 1' -U alice shop | head",
                "alice@h:5432/shop Prefer",
            ),
            (
                "psql \"postgresql://alice:s3@h:1/shop?sslmode=disable\"",
                "alice:s3@h:1/shop Disable",
            ),
            (
                "psql \"host=h port=1 user=alice password='a b' dbname=shop sslmode=require\"",
                "alice:a b@h:1/shop Require",
            ),
            (
                "PGSSLMODE=verify-full psql postgres://u@h/d",
                "u@h:5432/d VerifyFull",
            ),
            (
                "PGSSLMODE=disable psql 'postgres://u@h/d?sslmode=verify-full'",
                "u@h:5432/d VerifyFull",
            ),
            (
                "PGSSLMODE=verify-full psql 'host=h user=u dbname=d'",
                "u@h:5432/d VerifyFull",
            ),
            (
                "PGPASSWORD=s3 psql -U bob postgres://h",
                "bob:s3@h:5432/bob Prefer",
            ),
        ] {
            assert_eq!(read(text), expected, "{text}");
        }
    }

    #[test]
    fn broken_input_gets_a_reason_that_never_repeats_it() {
        for (text, expected) in [
            ("", "Paste a connection URL"),
            ("hello world", "not a connection URL"),
            ("it's psql I like", "not closed"),
            ("mysql://u:hunter2@h/d", "must start with postgres"),
            ("DATABASE_URL=mysql://u:hunter2@h/d", "must start with"),
            ("postgres://u:hunter2@/d", "URL"),
            ("postgres://u:hunter2@h:99999/d", "not a valid"),
            ("psql -h h -phunter2", "port"),
            ("psql -h", "no value"),
            (
                "PGSSLMODE=banana psql postgres://u@h/d",
                "Unsupported sslmode",
            ),
            ("psql 'password=hunter2", "not closed"),
            ("PGPASSWORD=hunter2", "not a connection URL"),
        ] {
            let error = parse_connection_text(text, "me").unwrap_err();
            assert_eq!(error.code(), "VALIDATION", "{text}");
            let message = error.message();
            assert!(message.contains(expected), "{text}: {message}");
            assert!(!message.contains("hunter2"), "{text}: {message}");
        }
    }

    #[test]
    fn odd_letters_do_not_break_it() {
        for text in [
            "ប្រាសាទ",
            "psql -ប",
            "ប=ប",
            "psql é=é",
            "=",
            "\\",
            "psql -",
            "psql --",
        ] {
            let _ = parse_connection_text(text, "me");
        }
    }
}
