//! Anthropic Messages <-> OpenAI Chat Completions translation, so Claude Code (which only speaks
//! the Messages API) can drive any OpenAI-compatible provider through the gateway.
//!
//! Covered: system prompt, text, base64 images, tool definitions / tool_choice, tool_use and
//! tool_result round trips, stop sequences, streaming (text + incremental tool arguments) and
//! usage. Thinking blocks and server tools have no Chat Completions equivalent and are dropped.

use serde_json::{json, Map, Value};
use std::collections::HashMap;

fn text_of_blocks(blocks: &[Value]) -> String {
    blocks.iter().filter_map(|b| (b["type"] == "text").then(|| b["text"].as_str().unwrap_or(""))).collect::<Vec<_>>().join("\n\n")
}

fn image_url(block: &Value) -> Option<String> {
    let src = &block["source"];
    match src["type"].as_str()? {
        "base64" => Some(format!("data:{};base64,{}", src["media_type"].as_str().unwrap_or("image/png"), src["data"].as_str()?)),
        "url" => src["url"].as_str().map(str::to_string),
        _ => None,
    }
}

fn tool_result_text(block: &Value) -> String {
    let mut text = match &block["content"] {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .map(|p| match p["type"].as_str() {
                Some("text") => p["text"].as_str().unwrap_or("").to_string(),
                Some("image") => "[image omitted: this provider's tool messages are text-only]".into(),
                _ => String::new(),
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    if block["is_error"] == true {
        text = format!("[tool error] {text}");
    }
    if text.is_empty() { "(no output)".into() } else { text }
}

/// JSON Schema keys some OpenAI-compatible servers reject; harmless to drop.
fn clean_schema(v: &Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(m.iter().filter(|(k, _)| k.as_str() != "$schema").map(|(k, v)| (k.clone(), clean_schema(v))).collect()),
        Value::Array(a) => Value::Array(a.iter().map(clean_schema).collect()),
        other => other.clone(),
    }
}

/// How a provider's Chat Completions requests are written.
#[derive(Debug, Clone, Copy, Default)]
pub struct ChatOpts<'a> {
    /// Send `max_completion_tokens` instead of `max_tokens` (OpenAI's newer models require it).
    pub max_completion_tokens: bool,
    /// `reasoning_effort`: the task's effort fitted into the levels the provider lists for the
    /// model (`Provider.wire`). None: the field is not sent.
    pub reasoning_effort: Option<&'a str>,
}

/// Anthropic `POST /v1/messages` body -> OpenAI `POST /chat/completions` body. Fields the Messages
/// API has and Chat Completions does not (`thinking`, `output_config`, `metadata`, …) are not
/// copied; the effort reaches the provider only as `opts.reasoning_effort`.
pub fn to_chat_request(req: &Value, opts: &ChatOpts) -> Result<Value, String> {
    let max_completion_tokens = opts.max_completion_tokens;
    let mut msgs: Vec<Value> = Vec::new();
    let system = match &req["system"] {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => text_of_blocks(blocks),
        _ => String::new(),
    };
    if !system.is_empty() {
        msgs.push(json!({ "role": "system", "content": system }));
    }
    for m in req["messages"].as_array().ok_or("messages missing")? {
        let role = if m["role"] == "assistant" { "assistant" } else { "user" };
        let blocks = match &m["content"] {
            Value::String(s) => {
                msgs.push(json!({ "role": role, "content": s }));
                continue;
            }
            Value::Array(b) => b,
            _ => continue,
        };
        if role == "assistant" {
            let text = text_of_blocks(blocks);
            let calls: Vec<Value> = blocks
                .iter()
                .filter(|b| b["type"] == "tool_use")
                .map(|b| json!({
                    "id": b["id"], "type": "function",
                    "function": { "name": b["name"], "arguments": serde_json::to_string(&b["input"]).unwrap_or_else(|_| "{}".into()) },
                }))
                .collect();
            let mut out = Map::new();
            out.insert("role".into(), "assistant".into());
            out.insert("content".into(), if text.is_empty() && !calls.is_empty() { Value::Null } else { Value::String(text) });
            if !calls.is_empty() {
                out.insert("tool_calls".into(), Value::Array(calls));
            }
            msgs.push(Value::Object(out));
        } else {
            // Tool results must directly follow the assistant's tool calls, so they go first.
            let mut parts: Vec<Value> = Vec::new();
            for b in blocks {
                match b["type"].as_str() {
                    Some("tool_result") => msgs.push(json!({ "role": "tool", "tool_call_id": b["tool_use_id"], "content": tool_result_text(b) })),
                    Some("text") => parts.push(json!({ "type": "text", "text": b["text"] })),
                    Some("image") => {
                        if let Some(url) = image_url(b) {
                            parts.push(json!({ "type": "image_url", "image_url": { "url": url } }));
                        }
                    }
                    _ => {}
                }
            }
            if !parts.is_empty() {
                let content = if parts.iter().all(|p| p["type"] == "text") {
                    Value::String(parts.iter().map(|p| p["text"].as_str().unwrap_or("")).collect::<Vec<_>>().join("\n\n"))
                } else {
                    Value::Array(parts)
                };
                msgs.push(json!({ "role": "user", "content": content }));
            }
        }
    }

    let mut out = Map::new();
    out.insert("model".into(), req["model"].clone());
    out.insert("messages".into(), Value::Array(msgs));
    if let Some(n) = req["max_tokens"].as_u64() {
        out.insert(if max_completion_tokens { "max_completion_tokens" } else { "max_tokens" }.into(), n.into());
    }
    for k in ["temperature", "top_p"] {
        if req[k].is_number() {
            out.insert(k.into(), req[k].clone());
        }
    }
    if let Some(stop) = req["stop_sequences"].as_array().filter(|s| !s.is_empty()) {
        out.insert("stop".into(), Value::Array(stop.clone()));
    }
    let tools: Vec<Value> = req["tools"]
        .as_array()
        .map(|ts| {
            ts.iter()
                .filter(|t| t.get("input_schema").is_some())
                .map(|t| json!({ "type": "function", "function": { "name": t["name"], "description": t["description"].as_str().unwrap_or(""), "parameters": clean_schema(&t["input_schema"]) } }))
                .collect()
        })
        .unwrap_or_default();
    if !tools.is_empty() {
        out.insert("tools".into(), Value::Array(tools));
        let tc = &req["tool_choice"];
        match tc["type"].as_str() {
            Some("any") => { out.insert("tool_choice".into(), "required".into()); }
            Some("none") => { out.insert("tool_choice".into(), "none".into()); }
            Some("tool") => { out.insert("tool_choice".into(), json!({ "type": "function", "function": { "name": tc["name"] } })); }
            _ => {}
        }
        if tc["disable_parallel_tool_use"] == true {
            out.insert("parallel_tool_calls".into(), false.into());
        }
    }
    if req["stream"] == true {
        out.insert("stream".into(), true.into());
        out.insert("stream_options".into(), json!({ "include_usage": true }));
    }
    if let Some(e) = opts.reasoning_effort {
        out.insert("reasoning_effort".into(), e.into());
    }
    Ok(Value::Object(out))
}

fn stop_reason(finish: Option<&str>, saw_tool: bool) -> &'static str {
    match finish {
        Some("tool_calls") | Some("function_call") => "tool_use",
        Some("length") => "max_tokens",
        _ if saw_tool => "tool_use",
        _ => "end_turn",
    }
}

fn parse_args(s: &str) -> Value {
    if s.trim().is_empty() {
        return json!({});
    }
    serde_json::from_str::<Value>(s).ok().filter(Value::is_object).unwrap_or_else(|| json!({}))
}

fn msg_id(raw: &Value) -> String {
    let base: String = raw.as_str().unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').take(64).collect();
    if base.is_empty() { format!("msg_ade_{}", crate::random_hex(12)) } else { format!("msg_{base}") }
}

fn tool_id(raw: &Value, n: usize) -> String {
    let s: String = raw.as_str().unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').take(64).collect();
    if s.is_empty() { format!("call_ade_{n}_{}", crate::random_hex(4)) } else { s }
}

/// Non-streaming OpenAI response -> Anthropic message.
pub fn from_chat_response(r: &Value, model: &str) -> Value {
    let msg = &r["choices"][0]["message"];
    let mut content = Vec::new();
    if let Some(t) = msg["content"].as_str().filter(|t| !t.is_empty()) {
        content.push(json!({ "type": "text", "text": t }));
    }
    let calls = msg["tool_calls"].as_array().cloned().unwrap_or_default();
    for (i, c) in calls.iter().enumerate() {
        content.push(json!({
            "type": "tool_use", "id": tool_id(&c["id"], i), "name": c["function"]["name"],
            "input": parse_args(c["function"]["arguments"].as_str().unwrap_or("")),
        }));
    }
    json!({
        "id": msg_id(&r["id"]), "type": "message", "role": "assistant",
        "model": r["model"].as_str().unwrap_or(model), "content": content,
        "stop_reason": stop_reason(r["choices"][0]["finish_reason"].as_str(), !calls.is_empty()),
        "stop_sequence": null,
        "usage": { "input_tokens": r["usage"]["prompt_tokens"].as_u64().unwrap_or(0), "output_tokens": r["usage"]["completion_tokens"].as_u64().unwrap_or(0) },
    })
}

fn sse(event: &Value) -> String {
    format!("event: {}\ndata: {}\n\n", event["type"].as_str().unwrap_or("message"), event)
}

/// A complete Anthropic message replayed as a Messages API event stream (for providers that
/// answer a streaming request with a single JSON body).
pub fn message_to_sse(msg: &Value) -> String {
    let mut out = String::new();
    let mut start = msg.clone();
    start["content"] = json!([]);
    start["stop_reason"] = Value::Null;
    out += &sse(&json!({ "type": "message_start", "message": start }));
    for (i, b) in msg["content"].as_array().cloned().unwrap_or_default().iter().enumerate() {
        if b["type"] == "text" {
            out += &sse(&json!({ "type": "content_block_start", "index": i, "content_block": { "type": "text", "text": "" } }));
            out += &sse(&json!({ "type": "content_block_delta", "index": i, "delta": { "type": "text_delta", "text": b["text"] } }));
        } else {
            out += &sse(&json!({ "type": "content_block_start", "index": i, "content_block": { "type": "tool_use", "id": b["id"], "name": b["name"], "input": {} } }));
            out += &sse(&json!({ "type": "content_block_delta", "index": i, "delta": { "type": "input_json_delta", "partial_json": b["input"].to_string() } }));
        }
        out += &sse(&json!({ "type": "content_block_stop", "index": i }));
    }
    out += &sse(&json!({ "type": "message_delta", "delta": { "stop_reason": msg["stop_reason"], "stop_sequence": null }, "usage": msg["usage"] }));
    out += &sse(&json!({ "type": "message_stop" }));
    out
}

enum Open {
    Text,
    Tool(u64),
}

/// Incremental translation of an OpenAI `chat.completion.chunk` stream into Messages API events.
pub struct StreamTranslator {
    model: String,
    started: bool,
    open: Option<Open>,
    index: usize,
    tools_seen: usize,
    finish: Option<String>,
    saw_tool: bool,
    usage: (u64, u64),
    finished: bool,
    /// OpenAI tool index -> already-closed marker, so a provider that re-sends an index after
    /// another call started cannot reopen a closed block.
    closed_tools: HashMap<u64, ()>,
}

impl StreamTranslator {
    pub fn new(model: &str) -> Self {
        Self { model: model.into(), started: false, open: None, index: 0, tools_seen: 0, finish: None, saw_tool: false, usage: (0, 0), finished: false, closed_tools: HashMap::new() }
    }

    fn start(&mut self, id: &Value, out: &mut String) {
        if self.started {
            return;
        }
        self.started = true;
        *out += &sse(&json!({
            "type": "message_start",
            "message": { "id": msg_id(id), "type": "message", "role": "assistant", "model": self.model, "content": [], "stop_reason": null, "stop_sequence": null, "usage": { "input_tokens": 0, "output_tokens": 0 } },
        }));
    }

    fn close(&mut self, out: &mut String) {
        if let Some(open) = self.open.take() {
            if let Open::Tool(i) = open {
                self.closed_tools.insert(i, ());
            }
            *out += &sse(&json!({ "type": "content_block_stop", "index": self.index }));
            self.index += 1;
        }
    }

    /// Feeds one `data:` payload (already parsed). Returns SSE text to send to the client.
    pub fn feed(&mut self, chunk: &Value) -> String {
        let mut out = String::new();
        if self.finished {
            return out;
        }
        if let Some(err) = chunk.get("error") {
            self.start(&Value::Null, &mut out);
            let message = err["message"].as_str().map(str::to_string).unwrap_or_else(|| err.to_string());
            out += &sse(&json!({ "type": "error", "error": { "type": "api_error", "message": message } }));
            return out;
        }
        self.start(&chunk["id"], &mut out);
        if let (Some(i), Some(o)) = (chunk["usage"]["prompt_tokens"].as_u64(), chunk["usage"]["completion_tokens"].as_u64()) {
            self.usage = (i, o);
        }
        let Some(choice) = chunk["choices"].as_array().and_then(|c| c.first()) else { return out };
        let delta = &choice["delta"];
        if let Some(text) = delta["content"].as_str().filter(|t| !t.is_empty()) {
            if !matches!(self.open, Some(Open::Text)) {
                self.close(&mut out);
                out += &sse(&json!({ "type": "content_block_start", "index": self.index, "content_block": { "type": "text", "text": "" } }));
                self.open = Some(Open::Text);
            }
            out += &sse(&json!({ "type": "content_block_delta", "index": self.index, "delta": { "type": "text_delta", "text": text } }));
        }
        for (pos, tc) in delta["tool_calls"].as_array().cloned().unwrap_or_default().iter().enumerate() {
            let ti = tc["index"].as_u64().unwrap_or(pos as u64);
            let same = matches!(self.open, Some(Open::Tool(i)) if i == ti);
            if !same {
                if self.closed_tools.contains_key(&ti) {
                    continue;
                }
                self.close(&mut out);
                let id = tool_id(&tc["id"], self.tools_seen);
                self.tools_seen += 1;
                self.saw_tool = true;
                out += &sse(&json!({ "type": "content_block_start", "index": self.index, "content_block": { "type": "tool_use", "id": id, "name": tc["function"]["name"].as_str().unwrap_or(""), "input": {} } }));
                self.open = Some(Open::Tool(ti));
            }
            if let Some(args) = tc["function"]["arguments"].as_str().filter(|a| !a.is_empty()) {
                out += &sse(&json!({ "type": "content_block_delta", "index": self.index, "delta": { "type": "input_json_delta", "partial_json": args } }));
            }
        }
        if let Some(f) = choice["finish_reason"].as_str() {
            self.finish = Some(f.to_string());
        }
        out
    }

    /// End of stream (`[DONE]` or connection closed).
    pub fn finish(&mut self) -> String {
        let mut out = String::new();
        if self.finished {
            return out;
        }
        self.start(&Value::Null, &mut out);
        self.close(&mut out);
        self.finished = true;
        out += &sse(&json!({
            "type": "message_delta",
            "delta": { "stop_reason": stop_reason(self.finish.as_deref(), self.saw_tool), "stop_sequence": null },
            "usage": { "input_tokens": self.usage.0, "output_tokens": self.usage.1 },
        }));
        out += &sse(&json!({ "type": "message_stop" }));
        out
    }

    pub fn usage(&self) -> (u64, u64) {
        self.usage
    }
}

/// Splits an SSE byte stream into `data:` payloads (joins multi-line data, skips comments).
#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
    data: Vec<String>,
}

impl SseParser {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(bytes);
        let mut events = Vec::new();
        while let Some(i) = self.buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.buf.drain(..=i).collect();
            let line = String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r']).to_string();
            if line.is_empty() {
                if !self.data.is_empty() {
                    events.push(self.data.join("\n"));
                    self.data.clear();
                }
            } else if let Some(d) = line.strip_prefix("data:") {
                self.data.push(d.strip_prefix(' ').unwrap_or(d).to_string());
            }
        }
        events
    }

    pub fn flush(&mut self) -> Option<String> {
        if !self.buf.is_empty() {
            let line = String::from_utf8_lossy(&std::mem::take(&mut self.buf)).trim_end().to_string();
            if let Some(d) = line.strip_prefix("data:") {
                self.data.push(d.trim_start().to_string());
            }
        }
        (!self.data.is_empty()).then(|| std::mem::take(&mut self.data).join("\n"))
    }
}

/// Maps an upstream error status/body to an Anthropic error type and message.
pub fn error_for(status: u16, body: &[u8]) -> (String, String) {
    let kind = match status {
        400 | 413 | 422 => "invalid_request_error",
        401 => "authentication_error",
        403 => "permission_error",
        404 => "not_found_error",
        429 => "rate_limit_error",
        529 | 503 => "overloaded_error",
        _ => "api_error",
    };
    let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let msg = v["error"]["message"].as_str().or_else(|| v["message"].as_str()).or_else(|| v["error"].as_str()).map(str::to_string)
        .unwrap_or_else(|| String::from_utf8_lossy(&body[..body.len().min(400)]).to_string());
    (kind.into(), format!("upstream {status}: {msg}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_mapping_covers_tools_and_results() {
        let req = json!({
            "model": "gpt-x", "max_tokens": 1024, "stream": true,
            "system": [{ "type": "text", "text": "You are Claude Code." }, { "type": "text", "text": "Be brief." }],
            "messages": [
                { "role": "user", "content": "list files" },
                { "role": "assistant", "content": [
                    { "type": "thinking", "thinking": "...", "signature": "x" },
                    { "type": "text", "text": "Sure." },
                    { "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": { "command": "ls" } },
                ]},
                { "role": "user", "content": [
                    { "type": "tool_result", "tool_use_id": "toolu_1", "content": [{ "type": "text", "text": "a.txt" }] },
                    { "type": "text", "text": "thanks" },
                    { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "AAAA" } },
                ]},
            ],
            "tools": [
                { "name": "Bash", "description": "run", "input_schema": { "$schema": "http://json-schema.org/draft-07/schema#", "type": "object", "properties": { "command": { "type": "string" } } } },
                { "type": "web_search_20260209", "name": "web_search" },
            ],
            "tool_choice": { "type": "auto", "disable_parallel_tool_use": true },
            "stop_sequences": ["END"],
        });
        let out = to_chat_request(&req, &ChatOpts { max_completion_tokens: true, reasoning_effort: None }).unwrap();
        let m = out["messages"].as_array().unwrap();
        assert_eq!(m[0], json!({ "role": "system", "content": "You are Claude Code.\n\nBe brief." }));
        assert_eq!(m[1], json!({ "role": "user", "content": "list files" }));
        assert_eq!(m[2]["content"], "Sure.");
        assert_eq!(m[2]["tool_calls"][0]["function"]["arguments"], "{\"command\":\"ls\"}");
        assert_eq!(m[3], json!({ "role": "tool", "tool_call_id": "toolu_1", "content": "a.txt" }));
        assert_eq!(m[4]["content"][1]["image_url"]["url"], "data:image/png;base64,AAAA");
        assert_eq!(out["max_completion_tokens"], 1024);
        assert!(out.get("max_tokens").is_none());
        assert_eq!(out["tools"].as_array().unwrap().len(), 1, "server tools are dropped");
        assert!(out["tools"][0]["function"]["parameters"].get("$schema").is_none());
        assert_eq!(out["parallel_tool_calls"], false);
        assert_eq!(out["stop"], json!(["END"]));
        assert_eq!(out["stream_options"]["include_usage"], true);
        assert!(out.get("reasoning_effort").is_none());
    }

    /// The effort reaches an OpenAI-format provider as `reasoning_effort`, only when the gateway
    /// names one; the Messages API's own fields never do.
    #[test]
    fn reasoning_effort_only_when_asked() {
        let req = json!({
            "model": "gpt-x", "max_tokens": 64, "messages": [{ "role": "user", "content": "hi" }],
            "output_config": { "effort": "high" }, "thinking": { "type": "adaptive" }, "speed": "fast", "metadata": { "user_id": "u" },
        });
        let plain = to_chat_request(&req, &ChatOpts::default()).unwrap();
        assert!(plain.get("reasoning_effort").is_none());
        let asked = to_chat_request(&req, &ChatOpts { max_completion_tokens: false, reasoning_effort: Some("low") }).unwrap();
        assert_eq!(asked["reasoning_effort"], "low");
        assert_eq!(asked["max_tokens"], 64);
        let keys: Vec<&String> = asked.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["max_tokens", "messages", "model", "reasoning_effort"]);
    }

    #[test]
    fn stream_translation_text_then_tool() {
        let mut t = StreamTranslator::new("gpt-x");
        let mut all = String::new();
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [{ "index": 0, "delta": { "role": "assistant", "content": "" } }] }));
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [{ "index": 0, "delta": { "content": "Let me look." } }] }));
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "id": "call_9", "type": "function", "function": { "name": "Read", "arguments": "" } }] } }] }));
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "function": { "arguments": "{\"file_path\":" } }] } }] }));
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [{ "index": 0, "delta": { "tool_calls": [{ "index": 0, "function": { "arguments": "\"a.txt\"}" } }] } }] }));
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }] }));
        all += &t.feed(&json!({ "id": "chatcmpl-1", "choices": [], "usage": { "prompt_tokens": 50, "completion_tokens": 7 } }));
        all += &t.finish();
        let events: Vec<Value> = all.split("\n\n").filter(|s| !s.is_empty()).map(|e| serde_json::from_str(e.split_once("data: ").unwrap().1).unwrap()).collect();
        let kinds: Vec<&str> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["message_start", "content_block_start", "content_block_delta", "content_block_stop", "content_block_start", "content_block_delta", "content_block_delta", "content_block_stop", "message_delta", "message_stop"]);
        assert_eq!(events[0]["message"]["id"], "msg_chatcmpl-1");
        assert_eq!(events[4]["content_block"], json!({ "type": "tool_use", "id": "call_9", "name": "Read", "input": {} }));
        assert_eq!(events[4]["index"], 1);
        let args: String = events[5..7].iter().map(|e| e["delta"]["partial_json"].as_str().unwrap()).collect();
        assert_eq!(serde_json::from_str::<Value>(&args).unwrap(), json!({ "file_path": "a.txt" }));
        assert_eq!(events[8]["delta"]["stop_reason"], "tool_use");
        assert_eq!(events[8]["usage"], json!({ "input_tokens": 50, "output_tokens": 7 }));
    }

    #[test]
    fn sse_parser_and_fallbacks() {
        let mut p = SseParser::default();
        let mut got = p.push(b": OPENROUTER PROCESSING\n\ndata: {\"a\":1}\n\ndata: [DO");
        got.extend(p.push(b"NE]\n\n"));
        assert_eq!(got, ["{\"a\":1}", "[DONE]"]);

        let msg = from_chat_response(&json!({
            "id": "x1", "model": "m", "choices": [{ "message": { "content": null, "tool_calls": [{ "id": "", "function": { "name": "Write", "arguments": "not json" } }] }, "finish_reason": "stop" }],
            "usage": { "prompt_tokens": 3, "completion_tokens": 4 },
        }), "m");
        assert_eq!(msg["stop_reason"], "tool_use");
        assert_eq!(msg["content"][0]["input"], json!({}));
        assert!(msg["content"][0]["id"].as_str().unwrap().starts_with("call_ade_"));
        let s = message_to_sse(&msg);
        assert!(s.starts_with("event: message_start") && s.contains("input_json_delta") && s.ends_with("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"));

        let (kind, m) = error_for(429, br#"{"error":{"message":"slow down"}}"#);
        assert_eq!((kind.as_str(), m.as_str()), ("rate_limit_error", "upstream 429: slow down"));
    }
}
