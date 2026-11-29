//! Shared application state handed to every handler.

use std::sync::Arc;

use crate::{config::Config, http::RateLimiter, store::DataStore};

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<Config>,
    pub data: Arc<DataStore>,
    /// Outbound HTTP for weather / LLM / APNs proxies. One pooled client.
    pub http: reqwest::Client,
    pub rate: Arc<RateLimiter>,
}

impl AppState {
    pub fn new(cfg: Config, data: DataStore) -> Self {
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .user_agent("citro-api/0.1")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            cfg: Arc::new(cfg),
            data: Arc::new(data),
            http,
            rate: Arc::new(RateLimiter::new()),
        }
    }
}
