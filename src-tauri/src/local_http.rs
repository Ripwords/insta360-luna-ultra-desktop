//! The request side of the localhost servers (viewfinder, webcam and local
//! control).
//!
//! All bind 127.0.0.1 only, but a web page could still reach them through
//! DNS rebinding: its own hostname re-pointed at 127.0.0.1. Such a request
//! carries the page's hostname in `Host`, so only requests naming the
//! loopback address or `localhost`, with the server's own port, are served.

use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::net::TcpStream;

/// A client must send its whole request head within this long.
pub(crate) const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
/// Longest body read. Everything asked of these servers fits many times over.
pub(crate) const MAX_BODY: usize = 64 * 1024;
/// Longest request head read; anything longer is not a request we serve.
pub(crate) const MAX_REQUEST: usize = 8 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Request {
    /// A GET for this path (query and fragment stripped), with a valid Host,
    /// and the request's `Origin` header if it sent exactly one.
    Get(String, Option<String>),
    /// A well-formed request whose `Host` is missing or not ours.
    WrongHost,
    /// Not a GET, malformed, too long, or never completed.
    Invalid,
}

/// Why no request head arrived.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum HeadError {
    /// The client closed, or the socket failed.
    Closed,
    TimedOut,
    TooLong,
}

/// Reads up to the blank line that ends the head, giving up after `limit`.
/// Returns everything read, which may run into the body.
pub(crate) async fn read_head(
    socket: &mut TcpStream,
    limit: Duration,
) -> Result<Vec<u8>, HeadError> {
    let mut head = Vec::new();
    let mut chunk = [0u8; 1024];
    let read = async {
        while head_len(&head).is_none() {
            let n = socket.read(&mut chunk).await.unwrap_or(0);
            if n == 0 {
                return Err(HeadError::Closed);
            }
            if head.len() + n > MAX_REQUEST {
                return Err(HeadError::TooLong);
            }
            head.extend_from_slice(&chunk[..n]);
        }
        Ok(())
    };
    match tokio::time::timeout(limit, read).await {
        Ok(result) => result.map(|()| head),
        Err(_) => Err(HeadError::TimedOut),
    }
}

/// Why no request body arrived.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum BodyError {
    /// The client closed, or the socket failed.
    Closed,
    TimedOut,
    TooLong,
    /// Sent in chunks, without saying how long it is.
    NoLength,
    /// A length that is not one number.
    BadLength,
}

/// Reads the body that follows `head`, giving up after `limit`. `already` is
/// what `read_head` returned past the head.
pub(crate) async fn read_body(
    socket: &mut TcpStream,
    head: &Head<'_>,
    already: &[u8],
    limit: Duration,
) -> Result<Vec<u8>, BodyError> {
    if head.header("transfer-encoding").next().is_some() {
        return Err(BodyError::NoLength);
    }
    let mut lengths = head.header("content-length");
    let length = match (lengths.next(), lengths.next()) {
        (None, _) => return Ok(Vec::new()),
        (Some(length), None) if length.bytes().all(|b| b.is_ascii_digit()) => length,
        _ => return Err(BodyError::BadLength),
    };
    if length.is_empty() {
        return Err(BodyError::BadLength);
    }
    // All digits, so failing to parse means it is too big for a usize
    let length = length.parse().unwrap_or(usize::MAX);
    if length > MAX_BODY {
        return Err(BodyError::TooLong);
    }
    let mut body = already[..already.len().min(length)].to_vec();
    let start = body.len();
    body.resize(length, 0);
    match tokio::time::timeout(limit, socket.read_exact(&mut body[start..])).await {
        Ok(Ok(_)) => Ok(body),
        Ok(Err(_)) => Err(BodyError::Closed),
        Err(_) => Err(BodyError::TimedOut),
    }
}

/// Length of the head, blank line included, once all of it is there.
pub(crate) fn head_len(bytes: &[u8]) -> Option<usize> {
    let end = bytes.windows(4).position(|w| w == b"\r\n\r\n")?;
    Some(end + 4)
}

/// A parsed request head.
pub(crate) struct Head<'a> {
    pub method: &'a str,
    /// The target, query and fragment stripped.
    pub path: &'a str,
    headers: Vec<(&'a str, &'a str)>,
}

impl<'a> Head<'a> {
    pub fn parse(bytes: &'a [u8]) -> Option<Self> {
        let head = std::str::from_utf8(&bytes[..head_len(bytes)?]).ok()?;
        let mut lines = head.split("\r\n");
        let mut request_line = lines.next()?.split(' ');
        let (method, target, _version) = (
            request_line.next()?,
            request_line.next()?,
            request_line.next()?,
        );
        Some(Head {
            method,
            path: target.split(['?', '#']).next().unwrap_or_default(),
            headers: lines
                .filter_map(|line| line.split_once(':'))
                .map(|(name, value)| (name.trim(), value.trim()))
                .collect(),
        })
    }

    /// Every value sent for a header, however often it was repeated.
    pub fn header<'s>(&'s self, name: &'s str) -> impl Iterator<Item = &'a str> + 's {
        self.headers
            .iter()
            .filter(move |(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| *value)
    }

    /// Whether exactly one `Host` was sent, naming the loopback address or
    /// `localhost` with our own port.
    pub fn names_us(&self, port: u16) -> bool {
        let mut hosts = self.header("host");
        let (Some(host), None) = (hosts.next(), hosts.next()) else {
            return false;
        };
        host.rsplit_once(':').is_some_and(|(name, host_port)| {
            (name == "127.0.0.1" || name.eq_ignore_ascii_case("localhost"))
                && host_port == port.to_string()
        })
    }
}

/// Reads and checks one request head, giving up after `limit`.
pub(crate) async fn read_request(socket: &mut TcpStream, limit: Duration) -> Request {
    let Ok(port) = socket.local_addr().map(|addr| addr.port()) else {
        return Request::Invalid;
    };
    match read_head(socket, limit).await {
        Ok(bytes) => parse(&bytes, port),
        Err(_) => Request::Invalid,
    }
}

fn parse(bytes: &[u8], port: u16) -> Request {
    let Some(head) = Head::parse(bytes).filter(|head| head.method == "GET") else {
        return Request::Invalid;
    };
    if !head.names_us(port) {
        return Request::WrongHost;
    }
    let mut origins = head.header("origin");
    let origin = origins.next().filter(|_| origins.next().is_none());
    Request::Get(head.path.to_string(), origin.map(str::to_string))
}

/// A complete, body-less response that closes the connection.
pub(crate) fn status_response(status: &str) -> Vec<u8> {
    format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").into_bytes()
}

pub(crate) const MISDIRECTED: &str = "421 Misdirected Request";
pub(crate) const BAD_REQUEST: &str = "400 Bad Request";

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpListener;

    fn get(host: Option<&str>) -> Vec<u8> {
        let host = host.map(|h| format!("Host: {h}\r\n")).unwrap_or_default();
        format!("GET /webcam.ts?x=1 HTTP/1.1\r\n{host}User-Agent: Lavf/61.7.100\r\n\r\n")
            .into_bytes()
    }

    #[test]
    fn loopback_and_localhost_with_our_port_are_served() {
        for host in [
            "127.0.0.1:49283",
            "localhost:49283",
            "LocalHost:49283",
            " 127.0.0.1:49283 ",
        ] {
            assert_eq!(
                parse(&get(Some(host)), 49283),
                Request::Get("/webcam.ts".into(), None),
                "{host}"
            );
        }
        let lower = b"GET / HTTP/1.1\r\nhost: 127.0.0.1:7\r\n\r\n";
        assert_eq!(parse(lower, 7), Request::Get("/".into(), None));
    }

    #[test]
    fn the_origin_header_is_carried_through() {
        let with = b"GET / HTTP/1.1\r\nHost: 127.0.0.1:7\r\norigin: tauri://localhost\r\n\r\n";
        assert_eq!(
            parse(with, 7),
            Request::Get("/".into(), Some("tauri://localhost".into()))
        );
        let twice = b"GET / HTTP/1.1\r\nHost: 127.0.0.1:7\r\nOrigin: a\r\nOrigin: b\r\n\r\n";
        assert_eq!(parse(twice, 7), Request::Get("/".into(), None));
    }

    #[test]
    fn any_other_host_is_misdirected() {
        for host in [
            Some("evil.example"),
            Some("evil.example:49283"),
            Some("127.0.0.1"),
            Some("127.0.0.1:1234"),
            Some("localhost"),
            Some("127.0.0.1:49283.evil.example"),
            Some("[::1]:49283"),
            Some(""),
            None,
        ] {
            assert_eq!(parse(&get(host), 49283), Request::WrongHost, "{host:?}");
        }
        let twice = b"GET / HTTP/1.1\r\nHost: 127.0.0.1:7\r\nHost: evil.example\r\n\r\n";
        assert_eq!(parse(twice, 7), Request::WrongHost);
    }

    #[test]
    fn non_get_and_garbage_are_invalid() {
        assert_eq!(
            parse(b"POST / HTTP/1.1\r\nHost: 127.0.0.1:7\r\n\r\n", 7),
            Request::Invalid
        );
        assert_eq!(parse(b"\xff\xfe\r\n\r\n", 7), Request::Invalid);
        assert_eq!(parse(b"GET\r\n\r\n", 7), Request::Invalid);
    }

    #[tokio::test]
    async fn a_silent_client_times_out() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        client.write_all(b"GET / HTTP/1.1\r\n").await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        let request = tokio::time::timeout(
            Duration::from_secs(2),
            read_request(&mut socket, Duration::from_millis(100)),
        )
        .await
        .expect("the read must give up on its own");
        assert_eq!(request, Request::Invalid);
    }

    #[tokio::test]
    async fn reads_a_request_split_across_writes() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let (mut socket, _) = listener.accept().await.unwrap();
        let request = format!("GET /a HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n");
        let (first, second) = request.as_bytes().split_at(10);
        client.write_all(first).await.unwrap();
        let writer = async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            client.write_all(second).await.unwrap();
        };
        let (request, ()) = tokio::join!(read_request(&mut socket, REQUEST_TIMEOUT), writer);
        assert_eq!(request, Request::Get("/a".into(), None));
    }
}
