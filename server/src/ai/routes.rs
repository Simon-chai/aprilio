//! AI 代理：浏览器不持有任何供应商密钥，全部经服务端转发。
//!
//! 本期实现 OpenAI 兼容协议（覆盖 openai / deepseek / moonshot / zhipu /
//! openrouter / ollama / 自建网关）。anthropic / gemini 的原生协议留待后续
//! 补适配层，现在明确返回 501，不静默降级。
//!
//! 请求 / 响应形状与桌面端 `ai.rs` 对齐，前端只需要换传输通道：
//! - 入参：`{ model?, temperature?, system_prompt?, messages, tools }`
//! - 出参：`{ content, tool_calls: [{ id, name, arguments }] }`

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::extractor::AuthedUser;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/ai/models", get(list_models))
        .route("/api/v1/ai/chat", post(chat))
}

#[derive(Debug, Deserialize)]
pub struct ChatRequest {
    pub model: Option<String>,
    pub temperature: Option<f64>,
    pub system_prompt: Option<String>,
    pub messages: Vec<Value>,
    #[serde(default)]
    pub tools: Vec<Value>,
}

#[derive(Debug, Serialize)]
pub struct ToolCallPayload {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Serialize)]
pub struct ChatResponse {
    pub content: String,
    pub tool_calls: Vec<ToolCallPayload>,
}

#[derive(Debug, Serialize)]
pub struct ModelOption {
    pub id: String,
    pub name: String,
}

fn base_url(state: &AppState) -> String {
    state
        .cfg
        .ai_base_url
        .clone()
        .unwrap_or_else(|| "https://api.openai.com/v1".to_string())
        .trim_end_matches('/')
        .to_string()
}

fn api_key(state: &AppState) -> AppResult<String> {
    state
        .cfg
        .ai_api_key
        .clone()
        .ok_or_else(|| {
            AppError::api(
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                "ai_unavailable",
                "服务端未配置 AI 服务",
            )
        })
}

fn ensure_openai_compatible(state: &AppState) -> AppResult<()> {
    let provider = state
        .cfg
        .ai_provider
        .as_deref()
        .unwrap_or("openai")
        .to_ascii_lowercase();
    if provider == "anthropic" || provider == "gemini" {
        return Err(AppError::api(
            axum::http::StatusCode::NOT_IMPLEMENTED,
            "ai_provider_unsupported",
            "该供应商暂不支持 Web 代理，请在桌面端使用",
        ));
    }
    Ok(())
}

/// 前端消息（role 标注的联合体）→ OpenAI messages
fn to_openai_messages(system_prompt: Option<&str>, messages: &[Value]) -> Vec<Value> {
    let mut out = Vec::with_capacity(messages.len() + 1);
    if let Some(system) = system_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        out.push(json!({ "role": "system", "content": system }));
    }

    for message in messages {
        let role = message.get("role").and_then(Value::as_str).unwrap_or("user");
        match role {
            "assistant" => {
                let content = message
                    .get("content")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let tool_calls = message
                    .get("toolCalls")
                    .and_then(Value::as_array)
                    .map(|calls| {
                        calls
                            .iter()
                            .map(|call| {
                                let id = call.get("id").and_then(Value::as_str).unwrap_or("");
                                let name =
                                    call.get("name").and_then(Value::as_str).unwrap_or("");
                                let arguments = call
                                    .get("arguments")
                                    .cloned()
                                    .unwrap_or_else(|| json!({}));
                                json!({
                                    "id": id,
                                    "type": "function",
                                    "function": {
                                        "name": name,
                                        "arguments": arguments.to_string()
                                    }
                                })
                            })
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();

                let mut item = json!({ "role": "assistant", "content": content });
                if !tool_calls.is_empty() {
                    item["tool_calls"] = Value::Array(tool_calls);
                }
                out.push(item);
            }
            "tool" => {
                out.push(json!({
                    "role": "tool",
                    "tool_call_id": message.get("toolCallId").and_then(Value::as_str).unwrap_or(""),
                    "content": message.get("content").and_then(Value::as_str).unwrap_or("")
                }));
            }
            _ => {
                out.push(json!({
                    "role": "user",
                    "content": message.get("content").and_then(Value::as_str).unwrap_or("")
                }));
            }
        }
    }
    out
}

fn to_openai_tools(tools: &[Value]) -> Vec<Value> {
    tools
        .iter()
        .map(|tool| {
            let name = tool.get("name").and_then(Value::as_str).unwrap_or("");
            let description = tool
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            let parameters = tool
                .get("schema")
                .cloned()
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            json!({
                "type": "function",
                "function": {
                    "name": name,
                    "description": description,
                    "parameters": parameters
                }
            })
        })
        .collect()
}

async fn chat(
    State(state): State<AppState>,
    authed: AuthedUser,
    Json(payload): Json<ChatRequest>,
) -> AppResult<Json<ChatResponse>> {
    ensure_openai_compatible(&state)?;
    let key = api_key(&state)?;
    let model = payload
        .model
        .or_else(|| state.cfg.ai_model.clone())
        .unwrap_or_else(|| "gpt-4o-mini".to_string());

    let mut body = json!({
        "model": model,
        "messages": to_openai_messages(payload.system_prompt.as_deref(), &payload.messages),
    });
    if let Some(temperature) = payload.temperature {
        body["temperature"] = json!(temperature);
    }
    if !payload.tools.is_empty() {
        body["tools"] = Value::Array(to_openai_tools(&payload.tools));
    }

    let response = reqwest::Client::new()
        .post(format!("{}/chat/completions", base_url(&state)))
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|err| {
            tracing::error!(error = %err, user = %authed.public_id, "AI 代理请求失败");
            AppError::api(
                axum::http::StatusCode::BAD_GATEWAY,
                "ai_upstream_error",
                "AI 服务暂时不可用",
            )
        })?;

    let status = response.status();
    let raw: Value = response.json().await.map_err(|err| {
        tracing::error!(error = %err, "AI 代理响应解析失败");
        AppError::api(
            axum::http::StatusCode::BAD_GATEWAY,
            "ai_upstream_error",
            "AI 服务返回异常",
        )
    })?;

    if !status.is_success() {
        tracing::warn!(status = %status, "AI 上游返回错误");
        return Err(AppError::api(
            axum::http::StatusCode::BAD_GATEWAY,
            "ai_upstream_error",
            "AI 服务暂时不可用",
        ));
    }

    let message = raw
        .get("choices")
        .and_then(Value::as_array)
        .and_then(|choices| choices.first())
        .and_then(|choice| choice.get("message"))
        .cloned()
        .unwrap_or_else(|| json!({}));

    let content = message
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let tool_calls = message
        .get("tool_calls")
        .and_then(Value::as_array)
        .map(|calls| {
            calls
                .iter()
                .map(|call| {
                    let id = call
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let function = call.get("function").cloned().unwrap_or_else(|| json!({}));
                    let name = function
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    let arguments = function
                        .get("arguments")
                        .and_then(Value::as_str)
                        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                        .unwrap_or_else(|| json!({}));
                    ToolCallPayload {
                        id,
                        name,
                        arguments,
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(Json(ChatResponse {
        content,
        tool_calls,
    }))
}

async fn list_models(
    State(state): State<AppState>,
    _authed: AuthedUser,
) -> AppResult<Json<Vec<ModelOption>>> {
    ensure_openai_compatible(&state)?;
    let key = api_key(&state)?;

    let raw: Value = reqwest::Client::new()
        .get(format!("{}/models", base_url(&state)))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "拉取模型列表失败");
            AppError::api(
                axum::http::StatusCode::BAD_GATEWAY,
                "ai_upstream_error",
                "模型列表拉取失败",
            )
        })?
        .json()
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "模型列表解析失败");
            AppError::api(
                axum::http::StatusCode::BAD_GATEWAY,
                "ai_upstream_error",
                "模型列表解析失败",
            )
        })?;

    let mut items: Vec<ModelOption> = raw
        .get("data")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|item| {
                    let id = item.get("id").and_then(Value::as_str)?;
                    Some(ModelOption {
                        id: id.to_string(),
                        name: id.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    items.sort_by(|a, b| a.id.cmp(&b.id));

    Ok(Json(items))
}
