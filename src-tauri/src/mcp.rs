//! The Model Context Protocol side of local control: what an AI assistant sees
//! at `POST /mcp`.
//!
//! Nothing here touches a socket or the camera. `read` turns a request into
//! either a finished reply or an action for the app, and `Call::reply` words
//! what the app answered.
//!
//! Two kinds of client are served, as the 2026-07-28 revision describes for a
//! dual-era server. A modern one states its version in the `_meta` of every
//! request. A legacy one opens with `initialize`. There are no sessions and no
//! event streams in either case, so every answer is one JSON object.

use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Map, Value};

use crate::local_control::{Action, Answer, Switch};
use crate::local_http::Head;

/// Revisions that carry their version in every request.
const MODERN: [&str; 1] = ["2026-07-28"];
/// Revisions that begin with `initialize`, newest first. 2025-03-26 is left out
/// because it obliges a server to take batches.
const LEGACY: [&str; 2] = ["2025-11-25", "2025-06-18"];

const VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES_KEY: &str = "io.modelcontextprotocol/clientCapabilities";
const SERVER_KEY: &str = "io.modelcontextprotocol/serverInfo";

const PARSE_ERROR: i32 = -32700;
const INVALID_REQUEST: i32 = -32600;
const METHOD_NOT_FOUND: i32 = -32601;
const INVALID_PARAMS: i32 = -32602;
const HEADER_MISMATCH: i32 = -32020;
const UNSUPPORTED_VERSION: i32 = -32022;

/// How long a client may keep the tool list. It only changes with the app.
const LIST_TTL_MS: u32 = 300_000;

const INSTRUCTIONS: &str = "Works an Insta360 Luna Ultra, a handheld gimbal camera, through the \
desktop app it is connected to. Call camera_status first: most tools need a connected camera, and \
the gimbal, tracking and look also need the preview open on the app's Camera page. Moving, zooming \
and recording happen on a real camera that a person may be using, so look before and after framing \
a shot. A refusal says what the person at the computer should do.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Era {
    Modern,
    Legacy,
}

/// A finished answer. Notifications get no body.
#[derive(Debug, PartialEq)]
pub(crate) struct Reply {
    pub status: &'static str,
    pub body: Option<Value>,
}

/// A tool call the app has yet to answer.
#[derive(Debug, PartialEq)]
pub(crate) struct Call {
    id: Value,
    era: Era,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Turn {
    Reply(Reply),
    Run(Call, Action),
}

fn failure(status: &'static str, id: Option<&Value>, code: i32, message: &str) -> Reply {
    let mut body = json!({ "jsonrpc": "2.0", "error": { "code": code, "message": message } });
    if let Some(id) = id {
        body["id"] = id.clone();
    }
    Reply {
        status,
        body: Some(body),
    }
}

const BAD: &str = "400 Bad Request";
const OK: &str = "200 OK";

impl Call {
    fn fail(&self, status: &'static str, code: i32, message: &str) -> Reply {
        failure(status, Some(&self.id), code, message)
    }

    fn result(&self, mut result: Value) -> Reply {
        if self.era == Era::Modern {
            result["resultType"] = "complete".into();
            result["_meta"] = json!({ SERVER_KEY: server_info() });
        }
        Reply {
            status: OK,
            body: Some(json!({ "jsonrpc": "2.0", "id": self.id, "result": result })),
        }
    }

    /// A tool that did not do what was asked. The assistant reads the reason.
    fn refused(&self, reason: &str) -> Reply {
        self.result(json!({ "content": [{ "type": "text", "text": reason }], "isError": true }))
    }

    /// `None` when the app never answered.
    pub fn reply(&self, answer: Option<Answer>) -> Reply {
        match answer {
            None => self.refused(
                "The app did not answer in time. Check camera_status before trying again.",
            ),
            Some(Answer::Refused { reason }) => self.refused(&reason),
            Some(Answer::Done { mut body, image }) => {
                body.retain(|_, value| !value.is_null());
                let mut content = Vec::new();
                if let Some(image) = image {
                    content.push(json!({
                        "type": "image", "data": image.data, "mimeType": image.mime_type,
                    }));
                }
                if !body.is_empty() || content.is_empty() {
                    let text = Value::Object(body).to_string();
                    content.push(json!({ "type": "text", "text": text }));
                }
                self.result(json!({ "content": content, "isError": false }))
            }
        }
    }
}

fn server_info() -> Value {
    json!({
        "name": "luna-ultra-desktop",
        "title": "Luna Ultra camera",
        "version": env!("CARGO_PKG_VERSION"),
    })
}

/// The one value of a header, or `None` if it is missing or repeated.
fn single<'a>(head: &Head<'a>, name: &str) -> Option<&'a str> {
    let mut values = head.header(name);
    values.next().filter(|_| values.next().is_none())
}

pub(crate) fn read(head: &Head<'_>, body: &[u8]) -> Turn {
    match interpret(head, body) {
        Ok(turn) => turn,
        Err(reply) => Turn::Reply(reply),
    }
}

fn interpret(head: &Head<'_>, body: &[u8]) -> Result<Turn, Reply> {
    let message: Value = serde_json::from_slice(body)
        .map_err(|_| failure(BAD, None, PARSE_ERROR, "The body is not JSON."))?;
    let malformed = |why: &str| failure(BAD, None, INVALID_REQUEST, why);
    let Some(message) = message.as_object() else {
        return Err(malformed("Send one JSON-RPC message at a time."));
    };
    if message.get("jsonrpc") != Some(&json!("2.0")) {
        return Err(malformed("This is not a JSON-RPC 2.0 message."));
    }
    let accepted = Reply {
        status: "202 Accepted",
        body: None,
    };
    let Some(method) = message.get("method") else {
        // An answer to a request this server never sends
        let answer = message.contains_key("result") || message.contains_key("error");
        return if answer {
            Ok(Turn::Reply(accepted))
        } else {
            Err(malformed("The message has no method."))
        };
    };
    let Some(method) = method.as_str() else {
        return Err(malformed("The method must be a string."));
    };
    let Some(id) = message.get("id") else {
        return Ok(Turn::Reply(accepted));
    };
    if !(id.is_string() || id.is_i64() || id.is_u64()) {
        return Err(malformed("The id must be a string or a whole number."));
    }

    let none = Map::new();
    let params = match message.get("params") {
        None => &none,
        Some(Value::Object(params)) => params,
        Some(_) => {
            let why = "The params must be an object.";
            return Err(failure(BAD, Some(id), INVALID_PARAMS, why));
        }
    };
    let call = Call {
        id: id.clone(),
        era: era(head, id, method, params)?,
    };
    dispatch(call, method, params)
}

/// Which kind of client is asking, once its version has been checked.
fn era(
    head: &Head<'_>,
    id: &Value,
    method: &str,
    params: &Map<String, Value>,
) -> Result<Era, Reply> {
    let refuse = |code, why: &str| failure(BAD, Some(id), code, why);
    let sent = single(head, "mcp-protocol-version");
    let meta = params.get("_meta");
    let Some(version) = meta.and_then(|meta| meta.get(VERSION_KEY)) else {
        if method == "initialize" {
            return Ok(Era::Legacy);
        }
        return match sent {
            Some(version) if MODERN.contains(&version) => Err(refuse(
                INVALID_PARAMS,
                &format!("The request's _meta has no {VERSION_KEY}."),
            )),
            Some(version) if !LEGACY.contains(&version) => {
                let known: Vec<_> = MODERN.iter().chain(&LEGACY).copied().collect();
                Err(unsupported(id, version, &known))
            }
            _ => Ok(Era::Legacy),
        };
    };

    let Some(version) = version.as_str() else {
        let why = format!("{VERSION_KEY} must be a string.");
        return Err(refuse(INVALID_PARAMS, &why));
    };
    let agrees = |name: &str, value: Option<&str>, expected: &str| {
        match value {
        Some(value) if value == expected => Ok(()),
        Some(value) => Err(refuse(
            HEADER_MISMATCH,
            &format!("Header mismatch: {name} header value '{value}' does not match body value '{expected}'"),
        )),
        None => Err(refuse(
            HEADER_MISMATCH,
            &format!("Header mismatch: the {name} header must be sent once"),
        )),
    }
    };
    agrees("MCP-Protocol-Version", sent, version)?;
    if !MODERN.contains(&version) {
        return Err(unsupported(id, version, &MODERN));
    }
    agrees("Mcp-Method", single(head, "mcp-method"), method)?;
    if method == "tools/call" {
        let name = single(head, "mcp-name").map(plain).transpose();
        let name = name.map_err(|()| {
            refuse(
                HEADER_MISMATCH,
                "Header mismatch: the Mcp-Name header is not valid base64",
            )
        })?;
        let expected = params.get("name").and_then(Value::as_str);
        agrees("Mcp-Name", name.as_deref(), expected.unwrap_or_default())?;
    }
    if !meta
        .and_then(|meta| meta.get(CAPABILITIES_KEY))
        .is_some_and(Value::is_object)
    {
        let why = format!("The request's _meta has no {CAPABILITIES_KEY}.");
        return Err(refuse(INVALID_PARAMS, &why));
    }
    Ok(Era::Modern)
}

fn unsupported(id: &Value, requested: &str, supported: &[&str]) -> Reply {
    let mut reply = failure(
        BAD,
        Some(id),
        UNSUPPORTED_VERSION,
        "Unsupported protocol version",
    );
    if let Some(body) = &mut reply.body {
        body["error"]["data"] = json!({ "supported": supported, "requested": requested });
    }
    reply
}

/// A header value as it was before the client made it safe to send.
fn plain(value: &str) -> Result<String, ()> {
    let wrapped = value
        .strip_prefix("=?base64?")
        .and_then(|rest| rest.strip_suffix("?="));
    match wrapped {
        None => Ok(value.to_string()),
        Some(text) => String::from_utf8(from_base64(text).ok_or(())?).map_err(|_| ()),
    }
}

fn from_base64(text: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut bytes = Vec::new();
    let (mut held, mut bits) = (0u32, 0);
    for letter in text.trim_end_matches('=').bytes() {
        let value = ALPHABET.iter().position(|known| *known == letter)?;
        held = (held << 6 | value as u32) & 0xffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((held >> bits) as u8);
        }
    }
    Some(bytes)
}

fn dispatch(call: Call, method: &str, params: &Map<String, Value>) -> Result<Turn, Reply> {
    let result = match (call.era, method) {
        (Era::Legacy, "initialize") => {
            let asked = params.get("protocolVersion").and_then(Value::as_str);
            let agreed = LEGACY.iter().find(|known| Some(**known) == asked);
            json!({
                "protocolVersion": agreed.unwrap_or(&LEGACY[0]),
                "capabilities": { "tools": {} },
                "serverInfo": server_info(),
                "instructions": INSTRUCTIONS,
            })
        }
        (Era::Legacy, "ping") => json!({}),
        (Era::Modern, "server/discover") => json!({
            "supportedVersions": MODERN,
            "capabilities": { "tools": {} },
            "instructions": INSTRUCTIONS,
            "ttlMs": LIST_TTL_MS,
            "cacheScope": "public",
        }),
        (era, "tools/list") => {
            let tools: Vec<_> = TOOLS.iter().map(Tool::describe).collect();
            let mut list = json!({ "tools": tools });
            if era == Era::Modern {
                list["ttlMs"] = LIST_TTL_MS.into();
                list["cacheScope"] = "public".into();
            }
            list
        }
        (_, "tools/call") => return call_tool(call, params),
        (era, _) => {
            let status = match era {
                Era::Modern => "404 Not Found",
                Era::Legacy => OK,
            };
            return Err(call.fail(status, METHOD_NOT_FOUND, "Method not found"));
        }
    };
    Ok(Turn::Reply(call.result(result)))
}

fn call_tool(call: Call, params: &Map<String, Value>) -> Result<Turn, Reply> {
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let Some(tool) = TOOLS.iter().find(|tool| tool.name == name) else {
        return Err(call.fail(OK, INVALID_PARAMS, &format!("Unknown tool: {name}")));
    };
    let arguments = params.get("arguments").cloned().unwrap_or(json!({}));
    match (tool.action)(arguments) {
        Ok(action) => Ok(Turn::Run(call, action)),
        Err(why) => Err(call.refused(&format!("{name} cannot take that: {why}"))),
    }
}

/// The app's shooting modes. A test holds this to `cameraModes.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    Video,
    Pure,
    Slowmo,
    Photo,
    Pano,
    Timelapse,
    Timeshift,
}

const MODES: [Mode; 7] = [
    Mode::Video,
    Mode::Pure,
    Mode::Slowmo,
    Mode::Photo,
    Mode::Pano,
    Mode::Timelapse,
    Mode::Timeshift,
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Nothing {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetMode {
    mode: Mode,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetZoom {
    zoom: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PointGimbal {
    pan: Option<f64>,
    tilt: Option<f64>,
    #[serde(default)]
    relative: bool,
}

fn take<T: DeserializeOwned>(arguments: Value) -> Result<T, String> {
    // A struct would also read an array, field by field
    if !arguments.is_object() {
        return Err("the arguments must be an object".into());
    }
    serde_json::from_value(arguments).map_err(|error| error.to_string())
}

struct Tool {
    name: &'static str,
    title: &'static str,
    description: &'static str,
    /// Properties and the required ones of the input schema.
    input: fn() -> (Value, Value),
    reads_only: bool,
    /// Asking twice leaves the camera as asking once does.
    idempotent: bool,
    action: fn(Value) -> Result<Action, String>,
}

const NO_INPUT: fn() -> (Value, Value) = || (json!({}), json!([]));

/// Clients keep this order, so new tools go at the end of their group.
const TOOLS: [Tool; 12] = [
    Tool {
        name: "camera_status",
        title: "Camera status",
        description: "What the camera is doing now: connected, shooting mode, recording and for \
how long, zoom and its limits, where the gimbal points in degrees, whether it is tracking a \
subject, battery percentage, and free storage. A value the camera has not reported is left out, \
which means unknown and not zero.",
        input: NO_INPUT,
        reads_only: true,
        idempotent: true,
        action: |input| take(input).map(|Nothing {}| Action::Status),
    },
    Tool {
        name: "look",
        title: "Look through the camera",
        description:
            "The current preview picture as a JPEG image. Use it to see what is in frame. \
It is a small preview frame, not a photo, and nothing is saved.",
        input: NO_INPUT,
        reads_only: true,
        idempotent: true,
        action: |input| take(input).map(|Nothing {}| Action::Look),
    },
    Tool {
        name: "start_recording",
        title: "Start recording",
        description: "Starts a recording to the camera's storage in the current mode. Every mode \
except photo and pano records. Refused if it is already recording.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: false,
        action: |input| take(input).map(|Nothing {}| Action::Recording { to: Switch::Start }),
    },
    Tool {
        name: "stop_recording",
        title: "Stop recording",
        description: "Stops the recording that is running and keeps the file on the camera.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: false,
        action: |input| take(input).map(|Nothing {}| Action::Recording { to: Switch::Stop }),
    },
    Tool {
        name: "take_photo",
        title: "Take a photo",
        description:
            "Takes one photo to the camera's storage. The camera must be in photo or pano \
mode, so use set_mode first if it is not.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: false,
        action: |input| take(input).map(|Nothing {}| Action::TakePhoto),
    },
    Tool {
        name: "set_mode",
        title: "Set the shooting mode",
        description: "Switches the shooting mode: video, pure (PureVideo, for low light), slowmo, \
photo, pano, timelapse, or timeshift (a moving timelapse). Refused while recording. Each mode \
keeps its own settings.",
        input: || {
            (
                json!({ "mode": { "type": "string", "enum": MODES } }),
                json!(["mode"]),
            )
        },
        reads_only: false,
        idempotent: true,
        action: |input| take(input).map(|SetMode { mode }| Action::SetMode { mode }),
    },
    Tool {
        name: "set_zoom",
        title: "Set the zoom",
        description: "Zooms to a factor as shown in the app, such as 1 or 2.5. The limits are \
zoomMin and zoomMax in camera_status.",
        input: || {
            (
                json!({ "zoom": { "type": "number", "description": "Zoom factor, 1 being the wide end." } }),
                json!(["zoom"]),
            )
        },
        reads_only: false,
        idempotent: true,
        action: |input| take(input).map(|SetZoom { zoom }| Action::SetZoom { zoom }),
    },
    Tool {
        name: "point_gimbal",
        title: "Point the gimbal",
        description: "Turns the camera to an angle, waits until it is there, and says where it \
points. Degrees are measured from the handle's own forward direction: positive pan turns right, \
positive tilt looks up. Pan reaches from -58 to 234 and tilt from -57 to 90. Give pan, tilt or \
both; an axis left out stays where it is. With relative true the degrees are added to where it \
points now. Ends subject tracking and head control.",
        input: || {
            (
                json!({
                    "pan": { "type": "number", "description": "Degrees, positive to the right." },
                    "tilt": { "type": "number", "description": "Degrees, positive upwards." },
                    "relative": {
                        "type": "boolean",
                        "default": false,
                        "description": "Move by these degrees instead of to them.",
                    },
                }),
                json!([]),
            )
        },
        reads_only: false,
        idempotent: false,
        action: |input| {
            let PointGimbal {
                pan,
                tilt,
                relative,
            } = take(input)?;
            if pan.is_none() && tilt.is_none() {
                return Err("give pan, tilt or both".into());
            }
            Ok(Action::PointGimbal {
                pan,
                tilt,
                relative,
            })
        },
    },
    Tool {
        name: "recenter_gimbal",
        title: "Recenter the gimbal",
        description: "Turns the camera back to face straight ahead. Ends subject tracking.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: true,
        action: |input| take(input).map(|Nothing {}| Action::RecenterGimbal),
    },
    Tool {
        name: "flip_gimbal",
        title: "Flip the gimbal",
        description: "Turns the camera around, between facing away from the person holding it and \
facing them. Calling it again turns it back. Ends subject tracking.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: false,
        action: |input| take(input).map(|Nothing {}| Action::FlipGimbal),
    },
    Tool {
        name: "start_tracking",
        title: "Start tracking",
        description: "Lets the camera pick a subject and follow it with the gimbal. tracking is \
true once it follows one, and searching is true while it still looks for one.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: true,
        action: |input| take(input).map(|Nothing {}| Action::Tracking { to: Switch::Start }),
    },
    Tool {
        name: "stop_tracking",
        title: "Stop tracking",
        description: "Stops following the subject. The gimbal stays where it points.",
        input: NO_INPUT,
        reads_only: false,
        idempotent: true,
        action: |input| take(input).map(|Nothing {}| Action::Tracking { to: Switch::Stop }),
    },
];

impl Tool {
    fn describe(&self) -> Value {
        let (properties, required) = (self.input)();
        let mut schema = json!({ "type": "object", "additionalProperties": false });
        if properties != json!({}) {
            schema["properties"] = properties;
        }
        if required != json!([]) {
            schema["required"] = required;
        }
        json!({
            "name": self.name,
            "title": self.title,
            "description": self.description,
            "inputSchema": schema,
            "annotations": {
                "title": self.title,
                "readOnlyHint": self.reads_only,
                "destructiveHint": false,
                "idempotentHint": self.idempotent,
                "openWorldHint": false,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_control::Image;

    fn turn(headers: &str, message: Value) -> Turn {
        let head = format!("POST /mcp HTTP/1.1\r\n{headers}\r\n");
        let head = Head::parse(head.as_bytes()).unwrap();
        read(&head, message.to_string().as_bytes())
    }

    fn replied(turn: Turn) -> (u16, Value) {
        match turn {
            Turn::Reply(Reply { status, body }) => {
                (status[..3].parse().unwrap(), body.unwrap_or_default())
            }
            Turn::Run(..) => panic!("reached the app"),
        }
    }

    fn legacy(method: &str, params: Value) -> Turn {
        turn(
            "MCP-Protocol-Version: 2025-11-25\r\n",
            json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }),
        )
    }

    fn meta() -> Value {
        json!({ VERSION_KEY: "2026-07-28", CAPABILITIES_KEY: {} })
    }

    fn modern_message(method: &str, mut params: Value) -> Value {
        params["_meta"] = meta();
        json!({ "jsonrpc": "2.0", "id": "a", "method": method, "params": params })
    }

    fn modern(method: &str, params: Value) -> Turn {
        let name = params["name"].as_str().unwrap_or_default().to_string();
        turn(
            &format!(
                "mcp-protocol-version: 2026-07-28\r\nMCP-METHOD: {method}\r\nMcp-Name: {name}\r\n"
            ),
            modern_message(method, params),
        )
    }

    fn action(name: &str, arguments: Value) -> Action {
        let params = json!({ "name": name, "arguments": arguments });
        match legacy("tools/call", params) {
            Turn::Run(_, action) => action,
            Turn::Reply(reply) => panic!("{reply:?}"),
        }
    }

    fn refusal(name: &str, arguments: Value) -> String {
        let (status, body) = replied(legacy(
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
        ));
        assert_eq!(status, 200);
        assert_eq!(body["result"]["isError"], true, "{body}");
        body["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .into()
    }

    #[test]
    fn initialize_agrees_on_a_version_both_know() {
        for (asked, agreed) in [
            ("2025-06-18", "2025-06-18"),
            ("2025-11-25", "2025-11-25"),
            ("2024-11-05", "2025-11-25"),
            ("2099-01-01", "2025-11-25"),
        ] {
            let message = json!({
                "jsonrpc": "2.0", "id": 0, "method": "initialize",
                "params": { "protocolVersion": asked, "capabilities": {}, "clientInfo": {} },
            });
            let (status, body) = replied(turn("", message));
            assert_eq!(status, 200);
            assert_eq!(body["id"], 0);
            assert_eq!(body["result"]["protocolVersion"], agreed);
            assert_eq!(body["result"]["capabilities"], json!({ "tools": {} }));
            assert!(body["result"].get("resultType").is_none());
        }
    }

    #[test]
    fn a_legacy_client_can_ping_list_and_notify() {
        assert_eq!(replied(legacy("ping", json!({}))).1["result"], json!({}));
        let (_, body) = replied(legacy("tools/list", json!({})));
        assert_eq!(body["result"]["tools"].as_array().unwrap().len(), 12);
        let note = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        assert_eq!(replied(turn("", note)), (202, Value::Null));
        let answer = json!({ "jsonrpc": "2.0", "id": 9, "result": {} });
        assert_eq!(replied(turn("", answer)), (202, Value::Null));
        let (status, body) = replied(legacy("resources/list", json!({})));
        assert_eq!((status, &body["error"]["code"]), (200, &json!(-32601)));
    }

    #[test]
    fn a_modern_client_needs_no_handshake() {
        let (status, body) = replied(modern("server/discover", json!({})));
        assert_eq!(status, 200);
        let result = &body["result"];
        assert_eq!(result["supportedVersions"], json!(["2026-07-28"]));
        assert_eq!(result["resultType"], "complete");
        assert_eq!(result["cacheScope"], "public");
        assert_eq!(
            result["_meta"][SERVER_KEY]["version"],
            env!("CARGO_PKG_VERSION")
        );
        let (_, list) = replied(modern("tools/list", json!({})));
        assert!(list["result"]["ttlMs"].is_u64());
        assert_eq!(list["result"]["resultType"], "complete");
        for gone in ["initialize", "ping", "subscriptions/listen"] {
            let (status, body) = replied(modern(gone, json!({})));
            assert_eq!((status, &body["error"]["code"]), (404, &json!(-32601)));
        }
    }

    #[test]
    fn modern_headers_must_match_the_body() {
        let version = "MCP-Protocol-Version: 2026-07-28\r\n";
        let call = json!({ "name": "look" });
        for headers in [
            String::new(),
            version.into(),
            format!("{version}Mcp-Method: tools/call\r\n"),
            format!("{version}Mcp-Method: tools/call\r\nMcp-Name: take_photo\r\n"),
            format!("{version}Mcp-Method: tools/call\r\nMcp-Name: =?base64?!!?=\r\n"),
            format!("{version}Mcp-Method: tools/list\r\nMcp-Name: look\r\n"),
            format!("{version}{version}Mcp-Method: tools/call\r\nMcp-Name: look\r\n"),
            "MCP-Protocol-Version: 2025-11-25\r\nMcp-Method: tools/call\r\nMcp-Name: look\r\n"
                .into(),
        ] {
            let (status, body) =
                replied(turn(&headers, modern_message("tools/call", call.clone())));
            assert_eq!(
                (status, &body["error"]["code"]),
                (400, &json!(-32020)),
                "{headers}"
            );
            assert_eq!(body["id"], "a");
        }
        let encoded =
            format!("{version}Mcp-Method: tools/call\r\nMcp-Name: =?base64?bG9vaw==?=\r\n");
        let ran = turn(&encoded, modern_message("tools/call", call));
        assert!(matches!(ran, Turn::Run(_, Action::Look)), "{ran:?}");
    }

    #[test]
    fn unknown_versions_are_told_what_would_work() {
        let headers = "MCP-Protocol-Version: 2027-01-01\r\nMcp-Method: tools/list\r\n";
        let mut message = modern_message("tools/list", json!({}));
        message["params"]["_meta"][VERSION_KEY] = "2027-01-01".into();
        let (status, body) = replied(turn(headers, message));
        assert_eq!((status, &body["error"]["code"]), (400, &json!(-32022)));
        assert_eq!(
            body["error"]["data"],
            json!({ "supported": ["2026-07-28"], "requested": "2027-01-01" })
        );

        let plain = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        let (status, body) = replied(turn("MCP-Protocol-Version: 1999\r\n", plain));
        assert_eq!((status, &body["error"]["code"]), (400, &json!(-32022)));
    }

    #[test]
    fn a_modern_request_without_its_metadata_is_refused() {
        let headers = "MCP-Protocol-Version: 2026-07-28\r\nMcp-Method: tools/list\r\n";
        let bare = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
        let mut half = modern_message("tools/list", json!({}));
        half["params"]["_meta"] = json!({ VERSION_KEY: "2026-07-28" });
        for message in [bare, half] {
            let (status, body) = replied(turn(headers, message));
            assert_eq!((status, &body["error"]["code"]), (400, &json!(-32602)));
        }
    }

    #[test]
    fn malformed_messages_are_refused_without_an_id() {
        let head = Head::parse(b"POST /mcp HTTP/1.1\r\n\r\n").unwrap();
        for (body, code) in [
            ("{", -32700),
            ("", -32700),
            ("[]", -32600),
            (r#"[{"jsonrpc":"2.0","id":1,"method":"ping"}]"#, -32600),
            (r#"{"id":1,"method":"ping"}"#, -32600),
            (r#"{"jsonrpc":"2.0","id":1}"#, -32600),
            (r#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#, -32600),
            (r#"{"jsonrpc":"2.0","id":1.5,"method":"ping"}"#, -32600),
            (r#"{"jsonrpc":"2.0","id":1,"method":7}"#, -32600),
        ] {
            let (status, reply) = replied(read(&head, body.as_bytes()));
            assert_eq!(
                (status, &reply["error"]["code"]),
                (400, &json!(code)),
                "{body}"
            );
            assert!(reply.get("id").is_none());
        }
    }

    #[test]
    fn every_tool_is_described_strictly_and_none_destroys() {
        let (_, list) = replied(legacy("tools/list", json!({})));
        for tool in list["result"]["tools"].as_array().unwrap() {
            let schema = &tool["inputSchema"];
            assert_eq!(schema["type"], "object", "{tool}");
            assert_eq!(schema["additionalProperties"], false, "{tool}");
            let hints = &tool["annotations"];
            assert_eq!(hints["destructiveHint"], false);
            let name = tool["name"].as_str().unwrap();
            assert_eq!(
                hints["readOnlyHint"],
                ["camera_status", "look"].contains(&name)
            );
            assert!(refusal(name, json!({ "extra": 1 })).contains("extra"));
        }
    }

    #[test]
    fn tools_become_actions() {
        assert_eq!(action("camera_status", json!({})), Action::Status);
        assert_eq!(
            action("stop_recording", json!({})),
            Action::Recording { to: Switch::Stop }
        );
        assert_eq!(
            action("start_tracking", json!({})),
            Action::Tracking { to: Switch::Start }
        );
        assert_eq!(
            action("set_mode", json!({ "mode": "slowmo" })),
            Action::SetMode { mode: Mode::Slowmo }
        );
        assert_eq!(
            action("set_zoom", json!({ "zoom": 2 })),
            Action::SetZoom { zoom: 2.0 }
        );
        assert_eq!(
            action("point_gimbal", json!({ "tilt": -10.5, "relative": true })),
            Action::PointGimbal {
                pan: None,
                tilt: Some(-10.5),
                relative: true
            }
        );
        let bare = legacy("tools/call", json!({ "name": "look" }));
        assert!(matches!(bare, Turn::Run(_, Action::Look)));
    }

    #[test]
    fn wrong_arguments_are_explained_to_the_assistant() {
        assert!(refusal("set_mode", json!({ "mode": "movie" })).contains("timelapse"));
        assert!(refusal("set_mode", json!({})).contains("mode"));
        assert!(refusal("set_mode", json!(["video"])).contains("object"));
        assert!(refusal("set_zoom", json!({ "zoom": "2" })).contains("set_zoom"));
        assert!(refusal("point_gimbal", json!({ "relative": true })).contains("pan"));
        let (status, body) = replied(modern("tools/call", json!({ "name": "delete_files" })));
        assert_eq!((status, &body["error"]["code"]), (200, &json!(-32602)));
        assert_eq!(body["error"]["message"], "Unknown tool: delete_files");
    }

    #[test]
    fn answers_become_tool_results() {
        let call = |era| Call { id: json!(3), era };
        let body = json!({ "connected": true, "battery": null });
        let done = |image| Answer::Done {
            body: body.as_object().unwrap().clone(),
            image,
        };
        let reply = call(Era::Modern).reply(Some(done(None))).body.unwrap();
        assert_eq!(reply["id"], 3);
        assert_eq!(reply["result"]["resultType"], "complete");
        assert_eq!(
            reply["result"]["content"],
            json!([{ "type": "text", "text": "{\"connected\":true}" }])
        );
        let image = Image {
            data: "AAAA".into(),
            mime_type: "image/jpeg".into(),
        };
        let reply = call(Era::Legacy).reply(Some(done(Some(image))));
        let content = &reply.body.unwrap()["result"]["content"];
        assert_eq!(
            content[0],
            json!({ "type": "image", "data": "AAAA", "mimeType": "image/jpeg" })
        );
        let refused = Answer::Refused {
            reason: "Nothing is recording.".into(),
        };
        let reply = call(Era::Legacy).reply(Some(refused)).body.unwrap();
        assert_eq!(reply["result"]["isError"], true);
        assert_eq!(
            reply["result"]["content"][0]["text"],
            "Nothing is recording."
        );
        let silence = call(Era::Legacy).reply(None).body.unwrap();
        assert_eq!(silence["result"]["isError"], true);
    }

    #[test]
    fn the_modes_are_the_ones_the_app_has() {
        let source = include_str!("../../app/utils/cameraModes.ts");
        let listed: Vec<_> = source
            .lines()
            .filter_map(|line| line.trim().strip_prefix("id: \"")?.strip_suffix("\","))
            .collect();
        let known = serde_json::to_value(MODES).unwrap();
        assert_eq!(json!(listed), known);
    }
}
