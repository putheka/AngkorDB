//! PostgreSQL servers on this computer, for the first launch: who answers on the usual ports.

use std::time::Duration;

use tokio::net::TcpStream;
use tokio::task::JoinSet;
use tokio::time::timeout;

/// The usual port, and the ones a second and third server get.
pub const USUAL_PORTS: std::ops::RangeInclusive<u16> = 5432..=5439;
const PATIENCE: Duration = Duration::from_millis(400);

/// "Do you speak SSL?": the first thing a client may ask. PostgreSQL answers with one letter, and
/// nobody has to sign in for it.
const SSL_REQUEST: [u8; 8] = [0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f];

async fn answers(port: u16) -> Option<()> {
    let stream = TcpStream::connect(("127.0.0.1", port)).await.ok()?;
    stream.writable().await.ok()?;
    if stream.try_write(&SSL_REQUEST).ok()? != SSL_REQUEST.len() {
        return None;
    }
    let mut answer = [0; 1];
    loop {
        stream.readable().await.ok()?;
        match stream.try_read(&mut answer) {
            Ok(1) => return matches!(answer[0], b'S' | b'N').then_some(()),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {}
            _ => return None,
        }
    }
}

/// The ports a PostgreSQL server answers on, in order.
pub async fn find(ports: impl IntoIterator<Item = u16>) -> Vec<u16> {
    let mut asking = JoinSet::new();
    for port in ports {
        asking.spawn(async move {
            let found = timeout(PATIENCE, answers(port)).await;
            matches!(found, Ok(Some(()))).then_some(port)
        });
    }
    let mut found: Vec<u16> = asking.join_all().await.into_iter().flatten().collect();
    found.sort_unstable();
    found
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    use super::*;

    /// A server that reads the question and gives this answer.
    fn server(answer: &'static [u8]) -> u16 {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut question = [0; 8];
            stream.read_exact(&mut question).unwrap();
            stream.write_all(answer).unwrap();
        });
        port
    }

    #[tokio::test]
    async fn only_servers_that_answer_like_postgres_are_found() {
        let with_ssl = server(b"S");
        let without_ssl = server(b"N");
        let web = server(b"HTTP/1.1 400 Bad Request\r\n");
        let hangs_up = server(b"");
        // Takes the connection and never says a word.
        let silent = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let silent_port = silent.local_addr().unwrap().port();
        let mut expected = vec![with_ssl, without_ssl];
        expected.sort_unstable();
        let found = find([with_ssl, web, without_ssl, hangs_up, silent_port, 1]).await;
        assert_eq!(found, expected);
    }
}
