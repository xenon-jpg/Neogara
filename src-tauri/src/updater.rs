use std::sync::atomic::{AtomicU8, Ordering};
use std::time::Duration;

use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

/// Renderer decision after the update banner is shown: 0 = pending,
/// 1 = accept (download and install now), 2 = defer until the next launch.
static UPDATE_DECISION: AtomicU8 = AtomicU8::new(0);
/// How long the updater waits for the banner decision before proceeding
/// with the install anyway (previous silent behaviour).
const DECISION_WAIT: Duration = Duration::from_secs(120);
const DECISION_POLL: Duration = Duration::from_millis(500);

/// Called from the renderer banner ("Обновить" / "Позже").
#[tauri::command]
pub fn update_decision(accept: bool) -> bool {
    UPDATE_DECISION.store(if accept { 1 } else { 2 }, Ordering::SeqCst);
    true
}

const TOKEN_VARIABLES: [&str; 3] = ["NEOGARA_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"];
const LATEST_RELEASE_URL: &str = "https://api.github.com/repos/xenon-jpg/Neogara/releases/latest";
const GITHUB_ASSET_PATH_PREFIX: &str = "/repos/xenon-jpg/Neogara/releases/assets/";
const INITIAL_DELAY: Duration = Duration::from_secs(10);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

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

/// Keep credentials in the native process. The React webview never receives
/// the token and does not need updater plugin capabilities.
pub(crate) fn spawn_auto_update(app: &AppHandle) {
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
            // Release assets are replaced on every publish, so their IDs (and
            // therefore the manifest API URL) must be resolved afresh.
            let update_result = async {
                let (manifest_url, manifest) = latest_manifest(token.as_deref()).await?;
                let updater = app
                    .updater_builder()
                    .timeout(REQUEST_TIMEOUT)
                    .endpoints(vec![manifest_url])
                    .and_then(|builder| {
                        // restore_update intentionally drops the builder's
                        // timeout from the restored Update. Apply the same
                        // bound in the client used for its download too.
                        let builder =
                            builder.configure_client(|client| client.timeout(REQUEST_TIMEOUT));
                        match authorization_header(token.as_deref()) {
                            Some(header) => builder.header("Authorization", header),
                            None => Ok(builder),
                        }
                    })
                    .and_then(|builder| builder.build())
                    .map_err(|error| error.to_string())?;
                // Fetching the manifest ourselves avoids the plugin's JSON
                // Accept header on an API asset URL. The plugin still performs
                // version/target selection, signature verification and install.
                updater
                    .restore_update(manifest)
                    .map_err(|error| error.to_string())
            }
            .await;

            match update_result {
                Ok(Some(update)) => {
                    eprintln!("Neogara update {} found; downloading and verifying it", update.version);
                    // Show the in-app banner and wait briefly for the user's
                    // choice. "Позже" stops checking until the next launch;
                    // no answer within DECISION_WAIT keeps the old behaviour
                    // of installing right away.
                    let _ = app.emit(
                        "neogara:update-available",
                        serde_json::json!({
                            "version": update.version,
                            "downloaded": false,
                            "canApplyNow": true,
                        }),
                    );
                    let mut waited = Duration::ZERO;
                    while waited < DECISION_WAIT
                        && UPDATE_DECISION.load(Ordering::SeqCst) == 0
                    {
                        tokio::time::sleep(DECISION_POLL).await;
                        waited += DECISION_POLL;
                    }
                    if UPDATE_DECISION.load(Ordering::SeqCst) == 2 {
                        eprintln!("Neogara update deferred until the next launch");
                        return;
                    }
                    match update.download_and_install(|_, _| {}, || {}).await {
                        Ok(()) => {
                            // Windows exits after launching the NSIS installer.
                            // Other desktop targets need an explicit relaunch.
                            #[cfg(not(windows))]
                            app.restart();
                            return;
                        }
                        Err(error) => {
                            eprintln!("Neogara update download or installation failed: {error}");
                        }
                    }
                }
                Ok(None) => {}
                Err(error) => {
                    eprintln!("Neogara update check failed: {error}");
                }
            }
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{
        authorization, authorization_header, github_asset_url, token_from,
        validate_manifest_asset_urls,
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
        assert_eq!(
            authorization_header(Some(" test-token ")).as_deref(),
            Some("Bearer test-token")
        );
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
}
