//! Local control: a small server on 127.0.0.1 that lets other programs on this
//! computer work the camera. Off until the user turns it on. An AI assistant
//! speaks MCP at `/mcp` (see `mcp.rs`). Scripts and hardware buttons have a few
//! plain addresses under `/api`.
//!
//! The server knows nothing about the camera. Each action goes to the webview
//! with a request id and the reply waits for its answer, so a button here
//! obeys the same locks and refusals as the one on screen.
//!
//! No token guards it, so a web page must not be able to reach it: a request
//! with an `Origin`, or a `Host` that is not ours, is refused, and no CORS
//! header is ever sent.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex, Semaphore};
use tokio::task::{JoinHandle, JoinSet};

use crate::liveview::write_within;
use crate::local_http::{
    head_len, read_body, read_head, BodyError, Head, HeadError, REQUEST_TIMEOUT,
};
use crate::mcp;

/// Requests handled at once. More wait to be accepted.
const MAX_CONNECTIONS: usize = 8;
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// Bytes and time spent reading past a request that is refused unread.
const DRAIN_LIMIT: u64 = 1024 * 1024;
const DRAIN_TIMEOUT: Duration = Duration::from_millis(500);
const ACCEPT_BACKOFF: Duration = Duration::from_millis(100);
/// Starting a recording or tracking waits for the camera to confirm it.
const ACTION_TIMEOUT: Duration = Duration::from_secs(20);
const STATUS_TIMEOUT: Duration = Duration::from_secs(3);
/// Ports below this need administrator rights.
const FIRST_PORT: u16 = 1024;
const REQUEST_EVENT: &str = "luna://local-control";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Switch {
    Start,
    Stop,
    Toggle,
}

/// What the app is asked to do. Mirrored by `ControlAction` in localControl.ts.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub(crate) enum Action {
    Recording {
        to: Switch,
    },
    Tracking {
        to: Switch,
    },
    TakePhoto,
    SetMode {
        mode: mcp::Mode,
    },
    SetZoom {
        zoom: f64,
    },
    /// Degrees. An axis left out stays where it is.
    PointGimbal {
        pan: Option<f64>,
        tilt: Option<f64>,
        relative: bool,
    },
    RecenterGimbal,
    FlipGimbal,
    Look,
    Status,
}

impl Action {
    fn timeout(self) -> Duration {
        match self {
            Action::Status | Action::Look => STATUS_TIMEOUT,
            _ => ACTION_TIMEOUT,
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize)]
struct Envelope {
    id: u64,
    action: Action,
}

/// What the webview made of an action.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Answer {
    Done {
        body: Map<String, Value>,
        image: Option<Image>,
    },
    Refused {
        reason: String,
    },
}

/// A picture, base64 encoded.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub data: String,
    pub mime_type: String,
}

/// What an address is for.
#[derive(Debug, PartialEq)]
enum Route {
    Mcp,
    Do(Action),
}

#[derive(Debug, PartialEq, Eq)]
enum Refusal {
    UnknownPath,
    WrongVerb { allow: &'static str },
}

/// Paths first, then the verb.
fn route(method: &str, path: &str) -> Result<Route, Refusal> {
    let post = |route| match method {
        "POST" => Ok(route),
        _ => Err(Refusal::WrongVerb { allow: "POST" }),
    };
    match path {
        "/mcp" => post(Route::Mcp),
        "/api/status" if method == "GET" => Ok(Route::Do(Action::Status)),
        "/api/status" => Err(Refusal::WrongVerb { allow: "GET" }),
        "/api/recording/start" => post(Route::Do(Action::Recording { to: Switch::Start })),
        "/api/recording/stop" => post(Route::Do(Action::Recording { to: Switch::Stop })),
        "/api/recording/toggle" => post(Route::Do(Action::Recording { to: Switch::Toggle })),
        "/api/tracking/toggle" => post(Route::Do(Action::Tracking { to: Switch::Toggle })),
        _ => Err(Refusal::UnknownPath),
    }
}

struct Response {
    status: &'static str,
    allow: Option<&'static str>,
    body: Option<Value>,
}

impl Response {
    fn error(status: &'static str, reason: &str) -> Self {
        Response {
            status,
            allow: None,
            body: Some(json!({ "ok": false, "error": reason })),
        }
    }

    fn bytes(&self) -> Vec<u8> {
        let body = self.body.as_ref().map(Value::to_string).unwrap_or_default();
        let kind = match self.body {
            Some(_) => "Content-Type: application/json\r\n",
            None => "",
        };
        let allow = self
            .allow
            .map(|verb| format!("Allow: {verb}\r\n"))
            .unwrap_or_default();
        format!(
            "HTTP/1.1 {}\r\n{kind}Content-Length: {}\r\n{allow}Cache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
            self.status,
            body.len()
        )
        .into_bytes()
    }
}

impl From<Refusal> for Response {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::UnknownPath => Response::error("404 Not Found", "There is nothing here."),
            Refusal::WrongVerb { allow } => Response {
                allow: Some(allow),
                ..Response::error("405 Method Not Allowed", &format!("Use {allow} here."))
            },
        }
    }
}

impl From<Answer> for Response {
    fn from(answer: Answer) -> Self {
        match answer {
            Answer::Done { mut body, .. } => {
                // Unknown is left out, so a client never reads it as a value
                body.retain(|_, value| !value.is_null());
                body.insert("ok".into(), true.into());
                Response {
                    status: "200 OK",
                    allow: None,
                    body: Some(Value::Object(body)),
                }
            }
            Answer::Refused { reason } => Response::error("409 Conflict", &reason),
        }
    }
}

impl From<mcp::Reply> for Response {
    fn from(reply: mcp::Reply) -> Self {
        Response {
            status: reply.status,
            allow: None,
            body: reply.body,
        }
    }
}

impl From<BodyError> for Response {
    fn from(error: BodyError) -> Self {
        match error {
            BodyError::TooLong => {
                Response::error("413 Content Too Large", "The request is too large.")
            }
            BodyError::NoLength => Response::error("411 Length Required", "Send a Content-Length."),
            BodyError::BadLength => {
                Response::error("400 Bad Request", "That is not an HTTP request.")
            }
            BodyError::TimedOut | BodyError::Closed => Response::error(
                "408 Request Timeout",
                "The request took too long to arrive.",
            ),
        }
    }
}

/// Requests waiting for the webview.
#[derive(Default)]
struct Pending {
    next: AtomicU64,
    waiting: StdMutex<HashMap<u64, oneshot::Sender<Answer>>>,
}

impl Pending {
    fn waiting(&self) -> MutexGuard<'_, HashMap<u64, oneshot::Sender<Answer>>> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn open(&self) -> (Ticket<'_>, oneshot::Receiver<Answer>) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.waiting().insert(id, tx);
        (Ticket { pending: self, id }, rx)
    }

    /// An answer nobody is waiting for any more is dropped.
    fn answer(&self, id: u64, answer: Answer) {
        if let Some(tx) = self.waiting().remove(&id) {
            let _ = tx.send(answer);
        }
    }
}

/// Forgets its request however the wait ends, including a server shut down
/// in the middle of it.
struct Ticket<'a> {
    pending: &'a Pending,
    id: u64,
}

impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        self.pending.waiting().remove(&self.id);
    }
}

/// Hands an action to the webview. False if it could not be sent.
type Send = Arc<dyn Fn(Envelope) -> bool + std::marker::Send + Sync>;

#[derive(Clone)]
struct Bridge {
    pending: Arc<Pending>,
    send: Send,
    /// Replaces the per-action limits in tests.
    limit: Option<Duration>,
}

impl Bridge {
    /// `None` when the app did not answer in time.
    async fn ask(&self, action: Action) -> Option<Answer> {
        let (ticket, answer) = self.pending.open();
        let sent = (self.send)(Envelope {
            id: ticket.id,
            action,
        });
        let limit = self.limit.unwrap_or(action.timeout());
        match tokio::time::timeout(limit, answer).await {
            Ok(Ok(answer)) if sent => Some(answer),
            _ => None,
        }
    }
}

async fn serve(listener: TcpListener, bridge: Bridge) {
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let mut clients = JoinSet::new();
    loop {
        let Ok(slot) = Arc::clone(&slots).acquire_owned().await else {
            return;
        };
        match listener.accept().await {
            Ok((socket, _)) => {
                let bridge = bridge.clone();
                clients.spawn(async move {
                    serve_client(socket, &bridge, REQUEST_TIMEOUT).await;
                    drop(slot);
                });
            }
            Err(error) => {
                log::warn!("local control accept failed: {error}");
                tokio::time::sleep(ACCEPT_BACKOFF).await;
            }
        }
        while clients.try_join_next().is_some() {}
    }
}

async fn serve_client(mut socket: TcpStream, bridge: &Bridge, limit: Duration) {
    let response = respond(&mut socket, bridge, limit).await;
    if let Some(response) = response {
        write_within(&mut socket, &response.bytes(), WRITE_TIMEOUT).await;
        drain(socket).await;
    }
}

/// Closing with bytes unread resets the connection, which can lose the reply,
/// so what is left of a request refused early is read first, within limits.
async fn drain(mut socket: TcpStream) {
    let _ = socket.shutdown().await;
    let mut rest = socket.take(DRAIN_LIMIT);
    let _ = tokio::time::timeout(
        DRAIN_TIMEOUT,
        tokio::io::copy(&mut rest, &mut tokio::io::sink()),
    )
    .await;
}

async fn respond(socket: &mut TcpStream, bridge: &Bridge, limit: Duration) -> Option<Response> {
    let port = socket.local_addr().ok()?.port();
    let bytes = match read_head(socket, limit).await {
        Ok(bytes) => bytes,
        Err(HeadError::Closed) => return None,
        Err(HeadError::TimedOut) => {
            return Some(Response::error(
                "408 Request Timeout",
                "The request took too long to arrive.",
            ))
        }
        Err(HeadError::TooLong) => {
            return Some(Response::error(
                "431 Request Header Fields Too Large",
                "The request is too large.",
            ))
        }
    };
    let Some(head) = Head::parse(&bytes) else {
        return Some(Response::error(
            "400 Bad Request",
            "That is not an HTTP request.",
        ));
    };
    if head.header("origin").next().is_some() {
        return Some(Response::error(
            "403 Forbidden",
            "Web pages may not control the camera.",
        ));
    }
    if !head.names_us(port) {
        return Some(Response::error(
            "421 Misdirected Request",
            "Use the address shown in the app.",
        ));
    }
    let route = match route(head.method, head.path) {
        Ok(route) => route,
        Err(refusal) => return Some(refusal.into()),
    };
    let already = &bytes[head_len(&bytes)?..];
    let body = match read_body(socket, &head, already, limit).await {
        Ok(body) => body,
        Err(error) => return Some(error.into()),
    };
    let response = match route {
        Route::Do(action) => match bridge.ask(action).await {
            Some(answer) => answer.into(),
            None => Response::error("504 Gateway Timeout", "The app did not answer in time."),
        },
        Route::Mcp => match mcp::read(&head, &body) {
            mcp::Turn::Reply(reply) => reply.into(),
            mcp::Turn::Run(call, action) => call.reply(bridge.ask(action).await).into(),
        },
    };
    Some(response)
}

struct Running {
    port: u16,
    server: JoinHandle<()>,
}

#[derive(Default)]
pub struct LocalControlState {
    /// Locked across start and stop.
    running: Mutex<Option<Running>>,
    pending: Arc<Pending>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalControlStatus {
    running: bool,
    port: Option<u16>,
}

impl LocalControlState {
    /// Serves on `port`. If another port is being served, that one closes once
    /// the new one is open, so a port that is taken leaves things as they were.
    async fn start(&self, port: u16, send: Send) -> Result<LocalControlStatus, String> {
        let mut running = self.running.lock().await;
        if running.as_ref().is_some_and(|current| current.port == port) {
            return Ok(status(running.as_ref()));
        }
        if port < FIRST_PORT {
            return Err(format!("Choose a port from {FIRST_PORT} to 65535."));
        }
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .await
            .map_err(|error| match error.kind() {
                ErrorKind::AddrInUse => {
                    format!("Port {port} is already used by another app. Choose a different one.")
                }
                _ => format!("Port {port} could not be opened: {error}"),
            })?;
        let bridge = Bridge {
            pending: Arc::clone(&self.pending),
            send,
            limit: None,
        };
        let server = tokio::spawn(serve(listener, bridge));
        close(running.replace(Running { port, server })).await;
        Ok(status(running.as_ref()))
    }

    async fn stop(&self) {
        let mut running = self.running.lock().await;
        close(running.take()).await;
    }
}

fn status(running: Option<&Running>) -> LocalControlStatus {
    LocalControlStatus {
        running: running.is_some(),
        port: running.map(|running| running.port),
    }
}

/// Awaited so the port is free, and every client gone, on return.
async fn close(running: Option<Running>) {
    if let Some(Running { server, .. }) = running {
        server.abort();
        let _ = server.await;
    }
}

pub async fn shutdown(state: &LocalControlState) {
    state.stop().await;
}

#[tauri::command]
pub async fn luna_local_control_start(
    app: AppHandle,
    state: State<'_, LocalControlState>,
    port: u16,
) -> Result<LocalControlStatus, String> {
    let send: Send = Arc::new(move |envelope| app.emit_to("main", REQUEST_EVENT, envelope).is_ok());
    state.start(port, send).await
}

#[tauri::command]
pub async fn luna_local_control_stop(state: State<'_, LocalControlState>) -> Result<(), String> {
    state.stop().await;
    Ok(())
}

#[tauri::command]
pub async fn luna_local_control_status(
    state: State<'_, LocalControlState>,
) -> Result<LocalControlStatus, String> {
    Ok(status(state.running.lock().await.as_ref()))
}

/// The webview's answer to one forwarded action.
#[tauri::command]
pub async fn luna_local_control_answer(
    state: State<'_, LocalControlState>,
    id: u64,
    answer: Answer,
) -> Result<(), String> {
    state.pending.answer(id, answer);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A server whose webview answers with `reply`, or never does.
    struct Server {
        port: u16,
        task: JoinHandle<()>,
        pending: Arc<Pending>,
        seen: Arc<StdMutex<Vec<Action>>>,
    }

    impl Drop for Server {
        fn drop(&mut self) {
            self.task.abort();
        }
    }

    async fn server(reply: Option<fn(Action) -> Answer>) -> Server {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let pending: Arc<Pending> = Arc::default();
        let seen: Arc<StdMutex<Vec<Action>>> = Arc::default();
        let send: Send = {
            let (pending, seen) = (Arc::clone(&pending), Arc::clone(&seen));
            Arc::new(move |envelope: Envelope| {
                seen.lock().unwrap().push(envelope.action);
                if let Some(reply) = reply {
                    pending.answer(envelope.id, reply(envelope.action));
                }
                true
            })
        };
        let bridge = Bridge {
            pending: Arc::clone(&pending),
            send,
            limit: Some(Duration::from_millis(100)),
        };
        Server {
            port,
            task: tokio::spawn(serve(listener, bridge)),
            pending,
            seen,
        }
    }

    fn done(_: Action) -> Answer {
        Answer::Done {
            body: Map::new(),
            image: None,
        }
    }

    async fn exchange(port: u16, request: &str) -> String {
        let mut client = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        client.write_all(request.as_bytes()).await.unwrap();
        let mut reply = String::new();
        tokio::time::timeout(Duration::from_secs(5), client.read_to_string(&mut reply))
            .await
            .expect("the server must close")
            .unwrap();
        reply
    }

    fn request(port: u16, line: &str, extra: &str) -> String {
        format!("{line} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{extra}\r\n")
    }

    async fn call(server: &Server, line: &str) -> (u16, Value) {
        parse(&exchange(server.port, &request(server.port, line, "")).await)
    }

    /// Every reply is JSON and grants no page access to it.
    fn parse(reply: &str) -> (u16, Value) {
        let (head, body) = reply.split_once("\r\n\r\n").expect(reply);
        assert!(head.contains("Content-Type: application/json"), "{head}");
        assert!(!head.to_lowercase().contains("access-control"), "{head}");
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        (status, serde_json::from_str(body).unwrap())
    }

    #[test]
    fn every_documented_path_routes() {
        let recording = |to| Ok(Route::Do(Action::Recording { to }));
        assert_eq!(
            route("POST", "/api/recording/start"),
            recording(Switch::Start)
        );
        assert_eq!(
            route("POST", "/api/recording/stop"),
            recording(Switch::Stop)
        );
        assert_eq!(
            route("POST", "/api/recording/toggle"),
            recording(Switch::Toggle)
        );
        assert_eq!(
            route("POST", "/api/tracking/toggle"),
            Ok(Route::Do(Action::Tracking { to: Switch::Toggle }))
        );
        assert_eq!(route("GET", "/api/status"), Ok(Route::Do(Action::Status)));
        assert_eq!(route("POST", "/mcp"), Ok(Route::Mcp));
    }

    #[test]
    fn unknown_paths_and_wrong_verbs_are_told_apart() {
        for path in [
            "/",
            "/api",
            "/api/recording",
            "/mcp/",
            "/api/recording/start/x",
            "/api/status/",
        ] {
            assert_eq!(route("POST", path), Err(Refusal::UnknownPath), "{path}");
        }
        for path in ["/api/tracking/toggle", "/api/recording/start", "/mcp"] {
            assert_eq!(
                route("GET", path),
                Err(Refusal::WrongVerb { allow: "POST" }),
                "{path}"
            );
        }
        assert_eq!(
            route("POST", "/api/status"),
            Err(Refusal::WrongVerb { allow: "GET" })
        );
    }

    #[test]
    fn actions_serialize_as_the_frontend_reads_them() {
        let wire = |action| serde_json::to_value(Envelope { id: 4, action }).unwrap();
        assert_eq!(
            wire(Action::Recording { to: Switch::Toggle }),
            json!({ "id": 4, "action": { "kind": "recording", "to": "toggle" } })
        );
        assert_eq!(
            wire(Action::PointGimbal {
                pan: Some(12.5),
                tilt: None,
                relative: true
            })["action"],
            json!({ "kind": "pointGimbal", "pan": 12.5, "tilt": null, "relative": true })
        );
        assert_eq!(
            wire(Action::SetMode {
                mode: mcp::Mode::Slowmo
            })["action"],
            json!({ "kind": "setMode", "mode": "slowmo" })
        );
        assert_eq!(wire(Action::TakePhoto)["action"]["kind"], "takePhoto");
        let answer = serde_json::from_value(json!({ "kind": "refused", "reason": "no" })).unwrap();
        assert!(matches!(answer, Answer::Refused { reason } if reason == "no"));
        let seen = serde_json::from_value(json!({
            "kind": "done", "body": {}, "image": { "data": "AA", "mimeType": "image/jpeg" },
        }));
        assert!(matches!(seen.unwrap(), Answer::Done { image: Some(_), .. }));
        let plain = serde_json::from_value(json!({ "kind": "done", "body": {} }));
        assert!(matches!(plain.unwrap(), Answer::Done { image: None, .. }));
    }

    #[tokio::test]
    async fn an_action_reaches_the_app_and_its_answer_comes_back() {
        let server = server(Some(|_| Answer::Done {
            body: json!({ "recording": true, "battery": null })
                .as_object()
                .unwrap()
                .clone(),
            image: None,
        }))
        .await;
        let (status, body) = call(&server, "POST /api/recording/start").await;
        assert_eq!(status, 200);
        assert_eq!(body, json!({ "ok": true, "recording": true }));
        assert_eq!(
            *server.seen.lock().unwrap(),
            [Action::Recording { to: Switch::Start }]
        );
        assert!(server.pending.waiting().is_empty());
    }

    #[tokio::test]
    async fn refusals_carry_their_reason() {
        let server = server(Some(|_| Answer::Refused {
            reason: "The camera is not connected.".into(),
        }))
        .await;
        let (status, body) = call(&server, "POST /api/recording/start").await;
        assert_eq!(status, 409);
        assert_eq!(
            body,
            json!({ "ok": false, "error": "The camera is not connected." })
        );
    }

    #[tokio::test]
    async fn an_app_that_never_answers_is_a_504() {
        let server = server(None).await;
        assert_eq!(call(&server, "GET /api/status").await.0, 504);
        assert!(server.pending.waiting().is_empty());
    }

    #[tokio::test]
    async fn errors_are_json_with_the_right_status() {
        let server = server(Some(done)).await;
        assert_eq!(call(&server, "GET /").await.0, 404);
        let reply = exchange(
            server.port,
            &request(server.port, "GET /api/tracking/toggle", ""),
        )
        .await;
        assert!(reply.contains("Allow: POST\r\n"), "{reply}");
        assert_eq!(parse(&reply).0, 405);
        assert_eq!(
            parse(&exchange(server.port, "nonsense\r\n\r\n").await).0,
            400
        );
        assert!(server.seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn web_pages_are_refused() {
        let server = server(Some(done)).await;
        for origin in ["https://evil.example", "null", "tauri://localhost", ""] {
            let origin = format!("Origin: {origin}\r\n");
            for line in ["POST /api/recording/start", "GET /api/status", "POST /mcp"] {
                let reply = exchange(server.port, &request(server.port, line, &origin)).await;
                assert_eq!(parse(&reply).0, 403, "{origin}");
            }
        }
        assert!(server.seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn foreign_hosts_are_refused() {
        let server = server(Some(done)).await;
        let port = server.port;
        for host in [
            format!("evil.example:{port}"),
            "127.0.0.1".into(),
            "127.0.0.1:1".into(),
            format!("0.0.0.0:{port}"),
        ] {
            let request = format!("POST /api/tracking/toggle HTTP/1.1\r\nHost: {host}\r\n\r\n");
            assert_eq!(parse(&exchange(port, &request).await).0, 421, "{host}");
        }
        let missing = exchange(port, "POST /api/tracking/toggle HTTP/1.1\r\n\r\n").await;
        assert_eq!(parse(&missing).0, 421);
        assert!(server.seen.lock().unwrap().is_empty());

        let named = format!("POST /api/tracking/toggle HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n");
        assert_eq!(parse(&exchange(port, &named).await).0, 200);
    }

    #[tokio::test]
    async fn oversized_requests_are_refused_and_small_bodies_ignored() {
        let server = server(Some(done)).await;
        let line = "POST /api/tracking/toggle";
        let small = request(server.port, line, "Content-Length: 2\r\n") + "{}";
        assert_eq!(parse(&exchange(server.port, &small).await).0, 200);
        let large = request(server.port, line, "Content-Length: 9999999\r\n");
        assert_eq!(parse(&exchange(server.port, &large).await).0, 413);
        let chunked = request(server.port, line, "Transfer-Encoding: chunked\r\n");
        assert_eq!(parse(&exchange(server.port, &chunked).await).0, 411);
        for length in ["", "x", "-1", "2\r\nContent-Length: 3"] {
            let odd = request(server.port, line, &format!("Content-Length: {length}\r\n"));
            assert_eq!(parse(&exchange(server.port, &odd).await).0, 400, "{length}");
        }
        assert_eq!(server.seen.lock().unwrap().len(), 1);
    }

    fn post(port: u16, body: &str) -> String {
        let length = format!("Content-Length: {}\r\n", body.len());
        request(port, "POST /mcp", &length) + body
    }

    #[tokio::test]
    async fn a_tool_call_reaches_the_app_and_its_result_comes_back() {
        let server = server(Some(done)).await;
        let ask = r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"look"}}"#;
        let (status, body) = parse(&exchange(server.port, &post(server.port, ask)).await);
        assert_eq!((status, &body["id"]), (200, &json!(5)));
        assert_eq!(*server.seen.lock().unwrap(), [Action::Look]);
        assert!(server.pending.waiting().is_empty());
    }

    #[tokio::test]
    async fn a_silent_app_is_a_tool_error() {
        let server = server(None).await;
        let ask = r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"look"}}"#;
        let (status, body) = parse(&exchange(server.port, &post(server.port, ask)).await);
        assert_eq!((status, &body["result"]["isError"]), (200, &json!(true)));
    }

    #[tokio::test]
    async fn notifications_are_accepted_without_a_body() {
        let server = server(Some(done)).await;
        let note = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        let reply = exchange(server.port, &post(server.port, note)).await;
        assert!(reply.starts_with("HTTP/1.1 202 Accepted\r\n"), "{reply}");
        assert!(reply.contains("Content-Length: 0\r\n"), "{reply}");
        assert!(reply.ends_with("\r\n\r\n"), "{reply}");
    }

    #[tokio::test]
    async fn a_body_that_arrives_late_is_read_whole() {
        let server = server(Some(done)).await;
        let padding = " ".repeat(30_000);
        let ask = format!(r#"{{"jsonrpc":"2.0","id":1,{padding}"method":"ping"}}"#);
        let whole = post(server.port, &ask);
        let (first, second) = whole.split_at(200);
        let mut client = TcpStream::connect((Ipv4Addr::LOCALHOST, server.port))
            .await
            .unwrap();
        client.write_all(first.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        client.write_all(second.as_bytes()).await.unwrap();
        let mut reply = String::new();
        client.read_to_string(&mut reply).await.unwrap();
        assert_eq!(parse(&reply).1["result"], json!({}));
    }

    #[tokio::test]
    async fn a_refusal_survives_a_body_nobody_read() {
        let server = server(Some(done)).await;
        let body = "x".repeat(400_000);
        let large = post(server.port, &body);
        assert_eq!(parse(&exchange(server.port, &large).await).0, 413);
        let length = format!(
            "Origin: https://evil.example\r\nContent-Length: {}\r\n",
            body.len()
        );
        let foreign = request(server.port, "POST /mcp", &length) + &body;
        assert_eq!(parse(&exchange(server.port, &foreign).await).0, 403);
    }

    #[tokio::test]
    async fn a_body_that_never_comes_times_out() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut client = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        let start = request(port, "POST /mcp", "Content-Length: 10\r\n") + "{";
        client.write_all(start.as_bytes()).await.unwrap();
        let (socket, _) = listener.accept().await.unwrap();
        let bridge = Bridge {
            pending: Arc::default(),
            send: Arc::new(|_| true),
            limit: None,
        };
        serve_client(socket, &bridge, Duration::from_millis(50)).await;
        let mut reply = String::new();
        client.read_to_string(&mut reply).await.unwrap();
        assert_eq!(parse(&reply).0, 408);
    }

    #[tokio::test]
    async fn a_slow_head_times_out() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut client = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        client.write_all(b"POST /api").await.unwrap();
        let (socket, _) = listener.accept().await.unwrap();
        let bridge = Bridge {
            pending: Arc::default(),
            send: Arc::new(|_| true),
            limit: None,
        };
        serve_client(socket, &bridge, Duration::from_millis(50)).await;
        let mut reply = String::new();
        client.read_to_string(&mut reply).await.unwrap();
        assert_eq!(parse(&reply).0, 408);
    }

    #[tokio::test]
    async fn clients_beyond_the_cap_wait_their_turn() {
        let server = server(Some(done)).await;
        let mut idle = Vec::new();
        for _ in 0..MAX_CONNECTIONS {
            idle.push(
                TcpStream::connect((Ipv4Addr::LOCALHOST, server.port))
                    .await
                    .unwrap(),
            );
        }
        let port = server.port;
        let waiting = tokio::spawn(async move {
            exchange(port, &request(port, "POST /api/tracking/toggle", "")).await
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(server.seen.lock().unwrap().is_empty());
        idle.pop();
        assert_eq!(parse(&waiting.await.unwrap()).0, 200);
    }

    async fn free_port() -> u16 {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        listener.local_addr().unwrap().port()
    }

    #[tokio::test]
    async fn a_taken_port_is_explained_and_leaves_the_old_one_serving() {
        let state = LocalControlState::default();
        let send: Send = Arc::new(|_| true);
        let first = free_port().await;
        state.start(first, Arc::clone(&send)).await.unwrap();

        let holder = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let taken = holder.local_addr().unwrap().port();
        let error = state.start(taken, Arc::clone(&send)).await.unwrap_err();
        assert!(error.contains("already used"), "{error}");
        assert_eq!(
            status(state.running.lock().await.as_ref()),
            LocalControlStatus {
                running: true,
                port: Some(first)
            }
        );
        assert!(state.start(80, send).await.is_err());
        state.stop().await;
    }

    #[tokio::test]
    async fn changing_the_port_and_stopping_free_the_old_ones() {
        let state = LocalControlState::default();
        let send: Send = Arc::new(|_| true);
        let first = free_port().await;
        state.start(first, Arc::clone(&send)).await.unwrap();
        let second = free_port().await;
        let now = state.start(second, send).await.unwrap();
        assert_eq!(now.port, Some(second));
        TcpListener::bind((Ipv4Addr::LOCALHOST, first))
            .await
            .expect("the old port is free");
        state.stop().await;
        state.stop().await;
        TcpListener::bind((Ipv4Addr::LOCALHOST, second))
            .await
            .expect("the port is free");
    }
}
