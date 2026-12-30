use std::sync::atomic::{AtomicBool, AtomicI32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const TOKEN_VARIABLES: [&str; 3] = ["NEOGARA_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"];
const LATEST_RELEASE_URL: &str = "https://api.github.com/repos/xenon-jpg/Neogara/releases/latest";
const GITHUB_ASSET_PATH_PREFIX: &str = "/repos/xenon-jpg/Neogara/releases/assets/";
const INITIAL_DELAY: Duration = Duration::from_secs(10);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// Event carrying updater states to the webview (`update://state`), matching
/// the Electron preload bridge payloads one-to-one.
const UPDATE_STATE_EVENT: &str = "update://state";

fn token_from(get: impl Fn(&str) -> Option<String>) -> Option<String> {
    for name in TOKEN_VARIABLES {
        if let Some(value) = get(name) {
            let value = value.trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

fn github_token() -> Option<String> {
    token_from(|name| std::env::var(name).ok())
}

fn authorization(token: &str) -> String {
    format!("Bearer {}", token.trim())
}

/// The runtime token is optional: it is only needed while the release
/// repository is private. On a public repository the same GitHub API
/// requests work without an Authorization header.
fn authorization_header(token: Option<&str>) -> Option<String> {
    token.map(authorization)
}

#[derive(Deserialize)]
struct GitHubRelease {
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    url: String,
}

/// Only GitHub's asset API is allowed here. The optional runtime token is
/// sent only to that API. In particular, do not send it to a release web URL
/// or to a CDN URL copied from an untrusted manifest.
fn github_asset_url(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    let asset_id = url.path().strip_prefix(GITHUB_ASSET_PATH_PREFIX)?;
    if url.scheme() != "https"
        || url.host_str() != Some("api.github.com")
        || url.port_or_known_default() != Some(443)
        || !url.username().is_empty()
        || url.password().is_some()
        || asset_id.is_empty()
        || !asset_id.bytes().all(|byte| byte.is_ascii_digit())
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some(url)
}

fn manifest_asset_url(release: &GitHubRelease) -> Option<Url> {
    release
        .assets
        .iter()
        .find(|asset| asset.name == "latest.json")
        .and_then(|asset| github_asset_url(&asset.url))
}

/// A static tauri-action manifest contains one API asset URL per platform.
/// Also accept the dynamic manifest form used by the updater plugin.
fn validate_manifest_asset_urls(manifest: &Value) -> Result<(), String> {
    if let Some(platforms) = manifest.get("platforms").and_then(Value::as_object) {
        for (target, platform) in platforms {
            let url = platform
                .get("url")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("Update manifest has no URL for {target}"))?;
            if github_asset_url(url).is_none() {
                return Err(format!("Update manifest has a non-GitHub asset URL for {target}"));
            }
        }
        return Ok(());
    }

    let url = manifest
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| "Update manifest has no asset URL".to_string())?;
    if github_asset_url(url).is_none() {
        return Err("Update manifest has a non-GitHub asset URL".to_string());
    }
    Ok(())
}

fn http_client() -> Result<reqwest::Client, String> {
    // reqwest's rustls-no-provider mode uses the same ring provider as the
    // updater plugin. Install it once before the first HTTPS request.
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent("neogara-updater")
        .timeout(REQUEST_TIMEOUT)
        .build()
        .map_err(|error| format!("Could not create update HTTP client: {error}"))
}

/// GitHub's web release-download URL does not accept a PAT on a private
/// repository. Resolve both the manifest and its assets through the GitHub
/// REST API instead; tauri-action writes API asset URLs into latest.json.
/// The API asset URLs also work without a token on a public repository, so
/// the Authorization header is only sent when a token is configured.
///
/// The manifest request uses octet-stream explicitly: GitHub returns asset
/// metadata for application/json, which is not an updater manifest. Reqwest's
/// default redirect policy removes Authorization on a cross-origin redirect to
/// GitHub's signed asset CDN.
async fn latest_manifest(token: Option<&str>) -> Result<(Url, Value), String> {
    let client = http_client()?;
    let mut release_request = client
        .get(LATEST_RELEASE_URL)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json");
    if let Some(header) = authorization_header(token) {
        release_request = release_request.header(reqwest::header::AUTHORIZATION, header);
    }
    let response = release_request
        .send()
        .await
        .map_err(|error| format!("Could not query the latest release: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "Latest release request returned HTTP {}",
            response.status()
        ));
    }
    let release: GitHubRelease = response
        .json()
        .await
        .map_err(|error| format!("Could not parse the latest release: {error}"))?;
    let manifest_url = manifest_asset_url(&release)
        .ok_or_else(|| "The latest release has no valid latest.json asset".to_string())?;

    let mut manifest_request = client
        .get(manifest_url.clone())
        .header(reqwest::header::ACCEPT, "application/octet-stream");
    if let Some(header) = authorization_header(token) {
        manifest_request = manifest_request.header(reqwest::header::AUTHORIZATION, header);
    }
    let response = manifest_request
        .send()
        .await
        .map_err(|error| format!("Could not download the update manifest: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "Update manifest request returned HTTP {}",
            response.status()
        ));
    }
    let manifest: Value = response
        .json()
        .await
        .map_err(|error| format!("Could not parse the update manifest: {error}"))?;
    validate_manifest_asset_urls(&manifest)?;
    Ok((manifest_url, manifest))
}

/// Firefox-style update behaviour, mirrored with the Electron shell and the
/// renderer's `Settings.updatePolicy`: download automatically, ask first, or
/// only look when the user presses the button in Settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum UpdatePolicy {
    Auto,
    Ask,
    Manual,
}

impl UpdatePolicy {
    fn parse(value: &str) -> Self {
        match value {
            "ask" => Self::Ask,
            "manual" => Self::Manual,
            _ => Self::Auto,
        }
    }
}

/// A downloaded and verified update waiting to be installed (on quit or via
/// the explicit restart action).
struct PendingUpdate {
    update: Update,
    bytes: Vec<u8>,
}

/// Shared updater state. Managed once in [`spawn_auto_update`] so the
/// commands below and the exit hook in lib.rs can always reach it.
pub(crate) struct UpdateRuntime {
    policy: Mutex<UpdatePolicy>,
    checking: AtomicBool,
    available: Mutex<Option<Update>>,
    pending: Mutex<Option<PendingUpdate>>,
    install_id: String,
}

impl UpdateRuntime {
    fn new(install_id: String) -> Self {
        Self {
            policy: Mutex::new(UpdatePolicy::Auto),
            checking: AtomicBool::new(false),
            available: Mutex::new(None),
            pending: Mutex::new(None),
            install_id,
        }
    }

    fn policy(&self) -> UpdatePolicy {
        *lock(&self.policy)
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Deterministic 0-99 bucket for an install id (FNV-1a). The Electron
/// updater uses the same hash so both shells stage a release identically.
fn rollout_bucket(install_id: &str) -> u32 {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in install_id.bytes() {
        hash ^= u32::from(byte);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    hash % 100
}

/// Staged rollout schedule shared with the Electron updater: a fresh release
/// reaches a deterministic slice of installs first and everyone after 48h.
/// Unknown release dates never block an update.
fn rollout_percent(release_unix: Option<i64>, now_unix: i64) -> u32 {
    let Some(released) = release_unix else {
        return 100;
    };
    let age_hours = (now_unix - released) as f64 / 3600.0;
    if age_hours < 12.0 {
        20
    } else if age_hours < 24.0 {
        50
    } else if age_hours < 48.0 {
        75
    } else {
        100
    }
}

fn passes_rollout(install_id: &str, release_unix: Option<i64>, now_unix: i64) -> bool {
    rollout_bucket(install_id) < rollout_percent(release_unix, now_unix)
}

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

/// A stable per-install id used only for the rollout bucket. It is generated
/// once in the app data directory and never leaves the machine. If storage
/// is unavailable, every such install shares one bucket instead of breaking
/// updates.
fn resolve_install_id(app: &AppHandle) -> String {
    let fallback = || "neogara-install".to_string();
    let Ok(dir) = app.path().app_data_dir() else {
        return fallback();
    };
    let file = dir.join("update-install-id");
    if let Ok(existing) = std::fs::read_to_string(&file) {
        let existing = existing.trim();
        if !existing.is_empty() {
            return existing.to_string();
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    // Best-effort persistence: the in-memory id still stages this session.
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::write(&file, format!("{id}\n"));
    id
}

fn emit_state(app: &AppHandle, payload: Value) {
    let _ = app.emit(UPDATE_STATE_EVENT, payload);
}

fn emit_error(app: &AppHandle, message: &str) {
    emit_state(app, json!({ "status": "error", "message": message }));
}

async fn fetch_update(app: &AppHandle, token: Option<&str>) -> Result<Option<Update>, String> {
    // Release assets are replaced on every publish, so their IDs (and
    // therefore the manifest API URL) must be resolved afresh.
    let (manifest_url, manifest) = latest_manifest(token).await?;
    let updater = app
        .updater_builder()
        .timeout(REQUEST_TIMEOUT)
        .endpoints(vec![manifest_url])
        .and_then(|builder| {
            // restore_update intentionally drops the builder's timeout from
            // the restored Update. Apply the same bound in the client used
            // for its download too.
            let builder = builder.configure_client(|client| client.timeout(REQUEST_TIMEOUT));
            match authorization_header(token) {
                Some(header) => builder.header("Authorization", header),
                None => Ok(builder),
            }
        })
        .and_then(|builder| builder.build())
        .map_err(|error| error.to_string())?;
    // Fetching the manifest ourselves avoids the plugin's JSON Accept header
    // on an API asset URL. The plugin still performs version/target
    // selection, signature verification and install.
    updater
        .restore_update(manifest)
        .map_err(|error| error.to_string())
}

async fn download_with_progress(
    app: AppHandle,
    update: &Update,
    version: &str,
) -> Result<Vec<u8>, String> {
    let downloaded = Arc::new(AtomicUsize::new(0));
    let last_percent = Arc::new(AtomicI32::new(-1));
    let app_progress = app.clone();
    let version_progress = version.to_string();
    let downloaded_bytes = downloaded;
    let last_emitted = last_percent;
    let bytes = update
        .download(
            move |chunk_length, content_length| {
                let total = downloaded_bytes.fetch_add(chunk_length, Ordering::Relaxed) + chunk_length;
                let percent = match content_length {
                    Some(total_len) if total_len > 0 => {
                        ((total as u64 * 100) / total_len).min(100) as i32
                    }
                    _ => -1,
                };
                if percent >= 0 && percent != last_emitted.load(Ordering::Relaxed) {
                    last_emitted.store(percent, Ordering::Relaxed);
                    emit_state(
                        &app_progress,
                        json!({
                            "status": "downloading",
                            "version": version_progress,
                            "percent": percent,
                        }),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

async fn download_and_store(
    app: &AppHandle,
    runtime: &UpdateRuntime,
    update: Update,
) -> Result<(), String> {
    let version = update.version.clone();
    let bytes = download_with_progress(app.clone(), &update, &version).await?;
    *lock(&runtime.pending) = Some(PendingUpdate { update, bytes });
    *lock(&runtime.available) = None;
    emit_state(
        app,
        json!({ "status": "downloaded", "version": version, "downloaded": true }),
    );
    Ok(())
}

async fn run_cycle_inner(
    app: &AppHandle,
    runtime: &UpdateRuntime,
    token: Option<&str>,
    manual: bool,
) -> Result<(), String> {
    emit_state(app, json!({ "status": "checking" }));
    let Some(update) = fetch_update(app, token).await? else {
        emit_state(app, json!({ "status": "uptodate" }));
        return Ok(());
    };
    let version = update.version.clone();
    // A previous cycle already downloaded this update: installing stays the
    // user's (or the exit hook's) job, so just re-report readiness.
    if lock(&runtime.pending).is_some() {
        emit_state(
            app,
            json!({ "status": "downloaded", "version": version, "downloaded": true }),
        );
        return Ok(());
    }
    // Staged rollout: background checks only reach this install once its
    // deterministic bucket falls inside the release-age percentage. An
    // explicit manual check always surfaces the update.
    let release_unix = update.date.map(|date| date.unix_timestamp());
    if !manual && !passes_rollout(&runtime.install_id, release_unix, now_unix()) {
        eprintln!("Neogara update {version} staged rollout: this install is deferred");
        emit_state(app, json!({ "status": "uptodate" }));
        return Ok(());
    }
    emit_state(
        app,
        json!({ "status": "available", "version": version, "downloaded": false }),
    );
    if runtime.policy() == UpdatePolicy::Auto && !manual {
        download_and_store(app, runtime, update).await?;
    } else {
        *lock(&runtime.available) = Some(update);
    }
    Ok(())
}

async fn run_cycle(app: &AppHandle, runtime: &UpdateRuntime, token: Option<&str>, manual: bool) {
    if runtime.checking.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Err(message) = run_cycle_inner(app, runtime, token, manual).await {
        eprintln!("Neogara update check failed: {message}");
        emit_error(app, &message);
    }
    runtime.checking.store(false, Ordering::SeqCst);
}

/// Renderer bridge implementation: persist the user's update policy.
/// Switching back to automatic starts a background cycle right away. The
/// `#[tauri::command]` wrappers live in lib.rs (command wrappers generated
/// in a submodule are not visible to `generate_handler!` in the crate root).
pub(crate) async fn set_update_policy_impl(app: &AppHandle, runtime: &UpdateRuntime, policy: &str) {
    let next = UpdatePolicy::parse(policy);
    let changed = *lock(&runtime.policy) != next;
    *lock(&runtime.policy) = next;
    if changed && next == UpdatePolicy::Auto {
        let token = github_token();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let runtime = app.state::<UpdateRuntime>();
            run_cycle(&app, &runtime, token.as_deref(), false).await;
        });
    }
}

/// Renderer bridge implementation: explicit "check now" from Settings.
/// Always allowed, including in the manual-only policy, and bypasses the
/// rollout gate.
pub(crate) fn check_for_updates_now_impl(app: AppHandle) -> Result<(), String> {
    let token = github_token();
    tauri::async_runtime::spawn(async move {
        let runtime = app.state::<UpdateRuntime>();
        run_cycle(&app, &runtime, token.as_deref(), true).await;
    });
    Ok(())
}

/// Renderer bridge implementation: download an available update the user
/// approved.
pub(crate) async fn download_update_impl(
    app: &AppHandle,
    runtime: &UpdateRuntime,
) -> Result<bool, String> {
    if lock(&runtime.pending).is_some() {
        return Ok(true);
    }
    let Some(update) = lock(&runtime.available).take() else {
        return Ok(false);
    };
    match download_and_store(app, runtime, update).await {
        Ok(()) => Ok(true),
        Err(message) => {
            emit_error(app, &message);
            Err(message)
        }
    }
}

/// Renderer bridge implementation: install the downloaded update now
/// (restart to apply).
pub(crate) fn apply_update_impl(app: &AppHandle, runtime: &UpdateRuntime) -> Result<bool, String> {
    let Some(pending) = lock(&runtime.pending).take() else {
        return Ok(false);
    };
    // On Windows install() verifies the bytes, launches the NSIS installer
    // and exits the process; other targets need the explicit relaunch below.
    pending
        .update
        .install(&pending.bytes)
        .map_err(|error| error.to_string())?;
    #[cfg(not(windows))]
    app.restart();
    Ok(true)
}

/// Exit hook (lib.rs `RunEvent::ExitRequested`): install a downloaded update
/// while the app quits, mirroring Electron's `autoInstallEvent = 'onQuit'`.
/// Returns true when an install was started and the exit must be prevented
/// so the installer can take over.
pub(crate) fn install_pending_on_exit(app: &AppHandle) -> bool {
    let runtime = app.state::<UpdateRuntime>();
    let Some(pending) = lock(&runtime.pending).take() else {
        return false;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let result = pending.update.install(&pending.bytes);
        #[cfg(not(windows))]
        if result.is_ok() {
            // The installer replaced the binary in place; relaunch into it.
            app.restart();
        }
        #[cfg(windows)]
        let _ = &app;
        if let Err(error) = result {
            eprintln!("Neogara update install on exit failed: {error}");
        }
    });
    true
}

/// Keep credentials in the native process. The React webview never receives
/// the token and does not need updater plugin capabilities.
pub(crate) fn spawn_auto_update(app: &AppHandle) {
    // Manage the runtime unconditionally so frontend commands can always
    // reach it; only the periodic loop below is restricted to release
    // builds on Windows.
    let _ = app.manage(UpdateRuntime::new(resolve_install_id(app)));
    // Development, smoke launches and non-Windows targets must not access the
    // Windows-only update channel.
    if cfg!(debug_assertions) || !cfg!(windows) {
        return;
    }
    // Optional on a public repository; required only while it stays private.
    let token = github_token();
    if token.is_some() {
        eprintln!("Neogara automatic updates enabled (authenticated GitHub feed)");
    } else {
        eprintln!("Neogara automatic updates enabled (public GitHub feed)");
    }
    let app = app.clone();

    tauri::async_runtime::spawn(async move {
        // Give the first window a chance to appear before network activity.
        tokio::time::sleep(INITIAL_DELAY).await;
        loop {
            let runtime = app.state::<UpdateRuntime>();
            // The manual-only policy pauses background checks entirely; the
            // renderer can still trigger cycles via check_for_updates_now.
            if runtime.policy() != UpdatePolicy::Manual {
                run_cycle(&app, &runtime, token.as_deref(), false).await;
            }
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{
        authorization, authorization_header, github_asset_url, passes_rollout, rollout_bucket,
        rollout_percent, token_from, validate_manifest_asset_urls, UpdatePolicy,
    };

    #[test]
    fn token_lookup_prefers_the_application_specific_variable() {
        let values = [
            ("NEOGARA_GITHUB_TOKEN", Some(" app-token ".to_string())),
            ("GH_TOKEN", Some("github-token".to_string())),
            ("GITHUB_TOKEN", Some("fallback-token".to_string())),
        ];
        let token = token_from(|name| {
            values
                .iter()
                .find(|(key, _)| *key == name)
                .and_then(|(_, value)| value.clone())
        });
        assert_eq!(token.as_deref(), Some("app-token"));
    }

    #[test]
    fn blank_tokens_are_ignored() {
        let token = token_from(|name| {
            if name == "GH_TOKEN" {
                Some("  ".to_string())
            } else {
                None
            }
        });
        assert_eq!(token, None);
    }

    #[test]
    fn authorization_does_not_expose_whitespace() {
        assert_eq!(authorization(" test-token "), "Bearer test-token");
    }

    #[test]
    fn authorization_header_is_optional_for_public_repositories() {
        assert_eq!(authorization_header(None), None);
        assert_eq!(authorization_header(Some(" test-token ")), Some("Bearer test-token".to_string()));
    }

    #[test]
    fn only_private_github_asset_api_urls_are_allowed() {
        assert!(github_asset_url(
            "https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/123"
        )
        .is_some());
        assert!(github_asset_url(
            "https://github.com/xenon-jpg/Neogara/releases/download/v1/app.exe"
        )
        .is_none());
        assert!(github_asset_url(
            "https://release-assets.githubusercontent.com/app.exe"
        )
        .is_none());
        assert!(github_asset_url(
            "https://api.github.com/repos/other/repository/releases/assets/123"
        )
        .is_none());
        assert!(github_asset_url("http://api.github.com/repos/xenon-jpg/Neogara/releases/assets/123").is_none());
        assert!(github_asset_url("https://user@api.github.com/repos/xenon-jpg/Neogara/releases/assets/123").is_none());
        assert!(github_asset_url("https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/123/other").is_none());
        assert!(github_asset_url("https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/not-a-number").is_none());
        assert!(github_asset_url("https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/123?token=secret").is_none());
    }

    #[test]
    fn manifest_cannot_redirect_credentials_to_another_host() {
        let valid = json!({
            "platforms": {
                "windows-x86_64": {
                    "url": "https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/123",
                    "signature": "signature"
                }
            }
        });
        assert!(validate_manifest_asset_urls(&valid).is_ok());

        let invalid = json!({
            "url": "https://example.com/app.zip",
            "signature": "signature"
        });
        assert!(validate_manifest_asset_urls(&invalid).is_err());
    }

    #[test]
    fn policy_parsing_defaults_to_auto() {
        assert_eq!(UpdatePolicy::parse("ask"), UpdatePolicy::Ask);
        assert_eq!(UpdatePolicy::parse("manual"), UpdatePolicy::Manual);
        assert_eq!(UpdatePolicy::parse("auto"), UpdatePolicy::Auto);
        assert_eq!(UpdatePolicy::parse("bogus"), UpdatePolicy::Auto);
        assert_eq!(UpdatePolicy::parse(""), UpdatePolicy::Auto);
    }

    #[test]
    fn rollout_schedule_follows_release_age() {
        let now = 1_800_000_000;
        assert_eq!(rollout_percent(None, now), 100);
        assert_eq!(rollout_percent(Some(now), now), 20);
        assert_eq!(rollout_percent(Some(now - 13 * 3600), now), 50);
        assert_eq!(rollout_percent(Some(now - 30 * 3600), now), 75);
        assert_eq!(rollout_percent(Some(now - 72 * 3600), now), 100);
    }

    #[test]
    fn rollout_bucket_is_stable_and_bounded() {
        for id in ["install-a", "install-b", "neogara-install", ""] {
            let bucket = rollout_bucket(id);
            assert!(bucket < 100);
            assert_eq!(bucket, rollout_bucket(id));
        }
    }

    #[test]
    fn rollout_gate_uses_bucket_against_schedule() {
        let now = 1_800_000_000;
        assert!(passes_rollout("any-install", None, now));
        assert!(passes_rollout("any-install", Some(now - 72 * 3600), now));
        let bucket = rollout_bucket("any-install");
        assert_eq!(passes_rollout("any-install", Some(now), now), bucket < 20);
        assert_eq!(passes_rollout("any-install", Some(now - 13 * 3600), now), bucket < 50);
        assert_eq!(passes_rollout("any-install", Some(now - 30 * 3600), now), bucket < 75);
    }
}
