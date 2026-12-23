use crate::local_config::{load_optional, LocalDekuConfig};
use anyhow::{anyhow, Result};
use reqwest::{Client, StatusCode};

pub struct DekuClient {
    http: Client,
    pub base_url: String,
    ssh_port: u16,
    global_domain: Option<String>,
}

/// Decode the `payload` field of a streamed event.
///
/// The daemon persists payloads as JSON-encoded strings, so the SSE body carries
/// a string that must be parsed a second time. Objects are passed through as-is
/// for forward compatibility.
pub fn event_payload(event: &serde_json::Value) -> serde_json::Value {
    match event.get("payload") {
        Some(serde_json::Value::String(raw)) => {
            serde_json::from_str(raw).unwrap_or(serde_json::Value::Null)
        }
        Some(value) => value.clone(),
        None => serde_json::Value::Null,
    }
}

impl DekuClient {
    pub fn new() -> Result<Self> {
        let config = load_optional()?.unwrap_or_default();
        let socket_path = config.effective_socket_path();
        let http = reqwest::Client::builder()
            .unix_socket(socket_path)
            .build()?;
        Ok(Self {
            http,
            base_url: base_url(&config),
            ssh_port: config.effective_ssh_port(),
            global_domain: config.global_domain,
        })
    }

    pub fn ssh_port(&self) -> u16 {
        self.ssh_port
    }

    pub fn global_domain(&self) -> Option<&str> {
        self.global_domain.as_deref()
    }

    pub async fn get(&self, path: &str) -> Result<serde_json::Value> {
        let url = format!("{}{path}", self.base_url);
        let res = self.http.get(&url).send().await?;
        self.handle_response(res).await
    }

    pub async fn post(&self, path: &str, body: serde_json::Value) -> Result<serde_json::Value> {
        let url = format!("{}{path}", self.base_url);
        let res = self.http.post(&url).json(&body).send().await?;
        self.handle_response(res).await
    }

    pub async fn put(&self, path: &str, body: serde_json::Value) -> Result<serde_json::Value> {
        let url = format!("{}{path}", self.base_url);
        let res = self.http.put(&url).json(&body).send().await?;
        self.handle_response(res).await
    }

    pub async fn delete(&self, path: &str) -> Result<()> {
        let url = format!("{}{path}", self.base_url);
        let res = self.http.delete(&url).send().await?;
        if res.status().is_success() || res.status() == StatusCode::NOT_FOUND {
            return Ok(());
        }
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        let message = serde_json::from_str::<serde_json::Value>(&body)
            .ok()
            .and_then(|value| {
                value
                    .get("error")
                    .and_then(serde_json::Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .unwrap_or(body);
        Err(anyhow!("HTTP {status}: {message}"))
    }

    /// POST a multipart/form-data body with a tar.gz file upload.
    pub async fn post_archive(
        &self,
        path: &str,
        archive_bytes: Vec<u8>,
    ) -> Result<serde_json::Value> {
        use reqwest::multipart::{Form, Part};
        let url = format!("{}{path}", self.base_url);
        let part = Part::bytes(archive_bytes)
            .file_name("archive.tar.gz")
            .mime_str("application/gzip")?;
        let form = Form::new().part("archive", part);
        let res = self.http.post(&url).multipart(form).send().await?;
        self.handle_response(res).await
    }

    /// Open an SSE stream and return once the daemon is sending events to it, so a request made
    /// next cannot have its first events missed. Read it with [`EventStream::read`].
    pub async fn open_sse(&self, path: &str) -> Result<EventStream> {
        let url = format!("{}{path}", self.base_url);
        let res = self
            .http
            .get(&url)
            .header("Accept", "text/event-stream")
            .send()
            .await?;
        Ok(EventStream(ensure_success(res).await?))
    }

    /// Stream SSE events, stopping after `idle` with no data.
    pub async fn stream_sse_idle(
        &self,
        path: &str,
        idle: std::time::Duration,
        on_line: impl FnMut(&str) -> bool,
    ) -> Result<()> {
        let url = format!("{}{path}", self.base_url);
        let res = self
            .http
            .get(&url)
            .header("Accept", "text/event-stream")
            .send()
            .await?;
        consume_sse(res, Some(idle), on_line).await
    }

    /// POST a JSON body and stream the SSE response, calling `on_line` for each
    /// `data:` field. Stops when `on_line` returns false.
    pub async fn stream_sse_post(
        &self,
        path: &str,
        body: serde_json::Value,
        on_line: impl FnMut(&str) -> bool,
    ) -> Result<()> {
        let url = format!("{}{path}", self.base_url);
        let res = self
            .http
            .post(&url)
            .header("Accept", "text/event-stream")
            .json(&body)
            .send()
            .await?;
        consume_sse(res, None, on_line).await
    }

    async fn handle_response(&self, res: reqwest::Response) -> Result<serde_json::Value> {
        let status = res.status();
        if status.is_success() {
            let text = res.text().await?;
            if text.is_empty() {
                return Ok(serde_json::Value::Null);
            }
            Ok(serde_json::from_str(&text)?)
        } else {
            let body = res.text().await.unwrap_or_default();
            let message = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|value| {
                    value
                        .get("error")
                        .and_then(serde_json::Value::as_str)
                        .map(ToOwned::to_owned)
                })
                .unwrap_or(body);
            Err(anyhow!("HTTP {status}: {message}"))
        }
    }
}

fn base_url(config: &LocalDekuConfig) -> String {
    format!("http://localhost:{}", config.effective_api_port())
}

/// An SSE stream the daemon has already started.
pub struct EventStream(reqwest::Response);

impl EventStream {
    /// Call `on_line` for each `data:` field. Stops when `on_line` returns false.
    pub async fn read(self, on_line: impl FnMut(&str) -> bool) -> Result<()> {
        consume_sse(self.0, None, on_line).await
    }
}

/// Turn an error response into the message the daemon sent with it.
async fn ensure_success(res: reqwest::Response) -> Result<reqwest::Response> {
    if res.status().is_success() {
        return Ok(res);
    }
    let status = res.status();
    let body = res.text().await.unwrap_or_default();
    let message = serde_json::from_str::<serde_json::Value>(&body)
        .ok()
        .and_then(|value| {
            value
                .get("error")
                .and_then(serde_json::Value::as_str)
                .map(ToOwned::to_owned)
        })
        .unwrap_or(body);
    Err(anyhow!("HTTP {status}: {message}"))
}

/// Parse an SSE response body, calling `on_line` for each `data:` field.
/// When `idle` is set, stops after that long with no data.
async fn consume_sse(
    res: reqwest::Response,
    idle: Option<std::time::Duration>,
    mut on_line: impl FnMut(&str) -> bool,
) -> Result<()> {
    use futures::StreamExt;

    let res = ensure_success(res).await?;
    let mut stream = res.bytes_stream();
    let mut buf = String::new();
    loop {
        let next = match idle {
            Some(idle) => match tokio::time::timeout(idle, stream.next()).await {
                Ok(next) => next,
                Err(_) => break,
            },
            None => stream.next().await,
        };
        let Some(chunk) = next else { break };
        let chunk = chunk?;
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            if let Some(data) = line.strip_prefix("data: ") {
                if !on_line(data) {
                    return Ok(());
                }
            }
        }
    }
    Ok(())
}
