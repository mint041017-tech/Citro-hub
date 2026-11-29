//! Binary entry point: load config, open the data store, serve the API.
//!
//! The Node server mounted every route twice — once at `/` and once under the
//! reverse-proxy prefix `/trashapi` (it stripped that prefix from `req.url`).
//! We reproduce that by mounting the same router at both places.

mod api;
mod auth;
mod bot;
mod config;
mod error;
mod http;
mod jobs;
mod push_delivery;
mod state;
mod store;
mod time;
mod upload;

use std::{net::SocketAddr, process::ExitCode};

use axum::{
    extract::DefaultBodyLimit,
    http::StatusCode,
    middleware,
    response::{IntoResponse, Response},
    routing::get,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

/// Generous ceiling: per-route limits (16 KB — 8 MB) are enforced in handlers
/// with the same Chinese error messages as the Node server. This only stops a
/// truly unbounded upload before it is buffered.
const BODY_LIMIT: usize = 32 * 1024 * 1024;

fn main() -> ExitCode {
    init_tracing();
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(err) => {
            tracing::error!(error = %err, "cannot start the async runtime");
            return ExitCode::FAILURE;
        }
    };

    match runtime.block_on(run()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            tracing::error!(error = %err, "server stopped with an error");
            ExitCode::FAILURE
        }
    }
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer())
        .init();
}

async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = config::Config::load();
    let data = store::DataStore::open(&cfg.data_dir)?;
    let bind = cfg.bind_addr();
    let state = state::AppState::new(cfg, data);

    tracing::info!(
        %bind,
        data_dir = %state.cfg.data_dir.display(),
        ai_enabled = state.cfg.ai_enabled(),
        apns_enabled = state.cfg.apns.enabled(),
        "citro-api starting"
    );

    jobs::spawn(state.clone());
    bot::start(state.clone()).await;

    let api = api::router();
    let app = api
        .clone()
        // `/trashapi/` (with trailing slash) is not matched by `nest`, while the
        // Node server treats it exactly like `/`.
        .route("/trashapi/", get(api::status))
        .nest("/trashapi", api)
        .fallback(not_found)
        .layer(middleware::from_fn(http::cors_middleware))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(bind).await?;
    tracing::info!("listening on http://{bind}");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;

    tracing::info!("server stopped");
    Ok(())
}

/// Parity with the Node server's catch-all: plain text, not JSON.
async fn not_found() -> Response {
    (
        StatusCode::NOT_FOUND,
        [("content-type", "text/plain; charset=utf-8")],
        "Not Found",
    )
        .into_response()
}

async fn shutdown_signal() {
    let ctrl_c = async {
        if let Err(err) = tokio::signal::ctrl_c().await {
            tracing::warn!(error = %err, "cannot listen for ctrl-c");
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(err) => tracing::warn!(error = %err, "cannot listen for SIGTERM"),
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    tracing::info!("shutdown signal received");
}
