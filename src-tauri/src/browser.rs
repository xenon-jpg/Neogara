use crate::{native_error, parse_http_url, safe_filename};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    webview::{
        DownloadEvent, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse,
        Webview, WebviewBuilder,
    },
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Window, WebviewUrl,
};
use url::Url;
use uuid::Uuid;

const READER_SCRIPT: &str = include_str!("reader.js");
const TAB_EVENT: &str = "neogara:tab-event";
const OPEN_WINDOW_EVENT: &str = "neogara:open-window";
const DOWNLOAD_EVENT: &str = "neogara:download";

#[derive(Clone, Copy, PartialEq, Eq)]
enum HistoryMove {
    Back,
    Forward,
}

struct TabRecord {
    url: String,
    title: String,
    incognito: bool,
    history: Vec<String>,
    history_index: usize,
    pending_move: Option<HistoryMove>,
}

impl TabRecord {
    fn new(url: String, incognito: bool) -> Self {
        let title = hostname(&url);
        Self {
            url: url.clone(),
            title,
            incognito,
            history: vec![url],
            history_index: 0,
            pending_move: None,
        }
    }

    fn can_go_back(&self) -> bool {
        self.history_index > 0
    }

    fn can_go_forward(&self) -> bool {
        self.history_index + 1 < self.history.len()
    }
}

#[derive(Clone)]
struct DownloadRecord {
    url: String,
    path: PathBuf,
    incognito: bool,
    created_at: u128,
}

pub struct BrowserState {
    tabs: Mutex<HashMap<String, TabRecord>>,
    downloads: Mutex<HashMap<String, DownloadRecord>>,
    permissions: Mutex<HashMap<String, HashMap<String, String>>>,
    normal_data_dir: PathBuf,
    incognito_data_dir: PathBuf,
}

impl BrowserState {
    pub(crate) fn new(app: &AppHandle) -> Result<Self, String> {
        let normal_data_dir = app
            .path()
            .app_data_dir()
            .map_err(native_error)?
            .join("webviews")
            .join("normal");
        // A process-specific directory prevents two Neogara instances from
        // clearing each other's private WebKit/WebView2 data.
        let incognito_data_dir = app
            .path()
            .app_cache_dir()
            .map_err(native_error)?
            .join(format!("neogara-incognito-{}", std::process::id()));
        std::fs::create_dir_all(&normal_data_dir).map_err(native_error)?;
        Ok(Self {
            tabs: Mutex::new(HashMap::new()),
            downloads: Mutex::new(HashMap::new()),
            permissions: Mutex::new(HashMap::new()),
            normal_data_dir,
            incognito_data_dir,
        })
    }
}

impl Drop for BrowserState {
    fn drop(&mut self) {
        // This is best-effort cleanup for a normal application exit. The
        // explicit clear_incognito command also waits before removing it.
        let _ = std::fs::remove_dir_all(&self.incognito_data_dir);
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TabEventPayload {
    #[serde(rename = "webContentsId")]
    web_contents_id: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    can_go_back: bool,
    can_go_forward: bool,
}

fn hostname(value: &str) -> String {
    Url::parse(value)
        .ok()
        .and_then(|url| url.host_str().map(str::to_lowercase))
        .unwrap_or_default()
}

fn valid_label(label: &str) -> bool {
    !label.is_empty()
        && label != "."
        && label != ".."
        && label.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | ':')
        })
}

fn finite(value: f64, allow_negative: bool) -> Result<f64, String> {
    if !value.is_finite() || (!allow_negative && value < 0.0) {
        return Err("Некорректные размеры native webview".to_string());
    }
    Ok(value)
}

fn get_webview(app: &AppHandle, label: &str) -> Result<Webview<tauri::Wry>, String> {
    app.get_webview(label)
        .ok_or_else(|| format!("Native webview «{label}» не найдена"))
}

fn emit_tab_event(
    app: &AppHandle,
    label: &str,
    kind: &str,
    url: Option<String>,
    title: Option<String>,
    error: Option<String>,
) {
    let (can_go_back, can_go_forward) = {
        let state = app.state::<BrowserState>();
        let tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
        tabs.get(label)
            .map(|record| (record.can_go_back(), record.can_go_forward()))
            .unwrap_or((false, false))
    };
    let payload = TabEventPayload {
        web_contents_id: label.to_string(),
        kind: kind.to_string(),
        url,
        title,
        error,
        can_go_back,
        can_go_forward,
    };
    let _ = app.emit(TAB_EVENT, payload);
}

/// Records both link navigations and the explicit back/forward commands. Tauri
/// does not expose Chromium's canGoBack/canGoForward, so Neogara keeps its own
/// history model and marks history moves before evaluating history.back().
fn record_navigation(app: &AppHandle, label: &str, url: &Url) -> bool {
    let value = url.to_string();
    let state = app.state::<BrowserState>();
    let mut tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
    let Some(record) = tabs.get_mut(label) else {
        return false;
    };
    let pending = record.pending_move.take();
    let target = match pending {
        Some(HistoryMove::Back) if record.history_index > 0 => {
            Some(record.history[record.history_index - 1].clone())
        }
        Some(HistoryMove::Forward) if record.can_go_forward() => {
            Some(record.history[record.history_index + 1].clone())
        }
        _ => None,
    };
    if let Some(target) = target.filter(|target| target == &value) {
        match pending {
            Some(HistoryMove::Back) => record.history_index -= 1,
            Some(HistoryMove::Forward) => record.history_index += 1,
            None => {}
        }
    } else if record.history.get(record.history_index).map(String::as_str) != Some(value.as_str()) {
        record.history.truncate(record.history_index + 1);
        record.history.push(value.clone());
        record.history_index = record.history.len() - 1;
    }
    record.url = value;
    true
}

fn clear_pending_move(app: &AppHandle, label: &str) {
    let state = app.state::<BrowserState>();
    let mut tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(record) = tabs.get_mut(label) {
        record.pending_move = None;
    }
}

fn permission_response(app: &AppHandle, label: &str, kind: PermissionKind) -> PermissionResponse {
    let state = app.state::<BrowserState>();
    let (url, incognito) = {
        let tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
        match tabs.get(label) {
            Some(record) => (record.url.clone(), record.incognito),
            None => return PermissionResponse::Default,
        }
    };
    // Tauri's synchronous hook cannot await the React prompt. Fail closed for
    // private tabs instead of silently falling back to a platform prompt.
    if incognito {
        return PermissionResponse::Deny;
    }
    let site = hostname(&url);
    let permissions = state
        .permissions
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let key = match kind {
        PermissionKind::Camera => "camera",
        PermissionKind::Microphone => "microphone",
        PermissionKind::Notifications => "notifications",
        PermissionKind::Geolocation => "geolocation",
        _ => return PermissionResponse::Default,
    };
    match permissions.get(&site).and_then(|rules| rules.get(key)).map(String::as_str) {
        Some("allow") => PermissionResponse::Allow,
        Some("deny") => PermissionResponse::Deny,
        _ => PermissionResponse::Default,
    }
}

fn normalize_permissions(
    value: HashMap<String, HashMap<String, String>>,
) -> HashMap<String, HashMap<String, String>> {
    let mut result = HashMap::new();
    for (site, rules) in value {
        let candidate = if site.contains("://") {
            site
        } else {
            format!("https://{site}")
        };
        let Ok(parsed) = Url::parse(&candidate) else {
            continue;
        };
        let Some(host) = parsed.host_str().map(str::to_lowercase) else {
            continue;
        };
        if host.is_empty() {
            continue;
        }
        let clean: HashMap<String, String> = rules
            .into_iter()
            .filter(|(key, choice)| {
                matches!(key.as_str(), "camera" | "microphone" | "notifications" | "geolocation")
                    && matches!(choice.as_str(), "ask" | "allow" | "deny")
            })
            .collect();
        if !clean.is_empty() {
            result.insert(host, clean);
        }
    }
    result
}

fn download_filename(url: &Url) -> String {
    let basename = Path::new(url.path())
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("neogara-download");
    safe_filename(basename)
}

fn unique_download_path(directory: &Path, filename: &str) -> PathBuf {
    let candidate = directory.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(filename);
    let stem = path.file_stem().and_then(|value| value.to_str()).unwrap_or("download");
    let extension = path.extension().and_then(|value| value.to_str());
    for index in 1..10_000 {
        let name = match extension {
            Some(extension) => format!("{stem} ({index}).{extension}"),
            None => format!("{stem} ({index})"),
        };
        let candidate = directory.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    directory.join(format!("{}-{}", Uuid::new_v4(), filename))
}

fn emit_download(
    app: &AppHandle,
    id: &str,
    kind: &str,
    url: &str,
    filename: &str,
    state: &str,
    path: &Path,
    error: Option<String>,
    incognito: bool,
    bytes: u64,
) {
    let mut payload = serde_json::json!({
        "id": id,
        "type": kind,
        "url": url,
        "filename": filename,
        "state": state,
        "receivedBytes": bytes,
        "totalBytes": bytes,
        "path": path.to_string_lossy(),
        "error": error,
    });
    if incognito {
        payload["incognito"] = serde_json::json!(true);
    }
    let _ = app.emit(DOWNLOAD_EVENT, payload);
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[tauri::command]
pub async fn create_browser_webview(
    app: AppHandle,
    window: Window,
    label: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    incognito: bool,
    active: bool,
) -> Result<(), String> {
    if !valid_label(&label) {
        return Err("Некорректная метка native webview".to_string());
    }
    let x = finite(x, true)?;
    let y = finite(y, true)?;
    let width = finite(width, false)?;
    let height = finite(height, false)?;
    let parsed = parse_http_url(&url)?;
    let data_dir = {
        let state = app.state::<BrowserState>();
        let mut tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
        if tabs.contains_key(&label) {
            return Err(format!("Native webview «{label}» уже существует"));
        }
        tabs.insert(label.clone(), TabRecord::new(parsed.to_string(), incognito));
        if incognito {
            state.incognito_data_dir.clone()
        } else {
            state.normal_data_dir.clone()
        }
    };
    if let Err(error) = std::fs::create_dir_all(&data_dir) {
        let state = app.state::<BrowserState>();
        state
            .tabs
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&label);
        return Err(native_error(error));
    }

    let navigation_app = app.clone();
    let navigation_label = label.clone();
    let page_app = app.clone();
    let page_label = label.clone();
    let title_app = app.clone();
    let title_label = label.clone();
    let window_app = app.clone();
    let window_label = label.clone();
    let download_app = app.clone();
    let download_label = label.clone();
    let permission_app = app.clone();
    let permission_label = label.clone();

    let builder = WebviewBuilder::<tauri::Wry>::new(label.clone(), WebviewUrl::External(parsed))
        .data_directory(data_dir)
        .incognito(incognito)
        .on_navigation(move |url| {
            if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
                return false;
            }
            if !record_navigation(&navigation_app, &navigation_label, url) {
                return false;
            }
            emit_tab_event(
                &navigation_app,
                &navigation_label,
                "navigated",
                Some(url.to_string()),
                None,
                None,
            );
            true
        })
        .on_page_load(move |_webview, payload| {
            let url = payload.url().to_string();
            let kind = match payload.event() {
                PageLoadEvent::Started => "started",
                PageLoadEvent::Finished => "loaded",
                _ => return,
            };
            let title = {
                let state = page_app.state::<BrowserState>();
                let tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
                tabs.get(&page_label).map(|record| record.title.clone())
            };
            emit_tab_event(&page_app, &page_label, kind, Some(url), title, None);
        })
        .on_document_title_changed(move |_webview, title| {
            let url = {
                let state = title_app.state::<BrowserState>();
                let mut tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
                match tabs.get_mut(&title_label) {
                    Some(record) => {
                        record.title = title.clone();
                        Some(record.url.clone())
                    }
                    None => None,
                }
            };
            if let Some(url) = url {
                emit_tab_event(&title_app, &title_label, "title", Some(url), Some(title), None);
            }
        })
        .on_new_window(move |url, _features| {
            if matches!(url.scheme(), "http" | "https") && url.host_str().is_some() {
                let _ = window_app.emit(
                    OPEN_WINDOW_EVENT,
                    serde_json::json!({
                        "webContentsId": window_label.clone(),
                        "url": url.to_string(),
                    }),
                );
            }
            NewWindowResponse::<tauri::Wry>::Deny
        })
        .on_download(move |_webview, event| {
            match event {
                DownloadEvent::Requested { url, destination } => {
                    let directory = match download_app.path().download_dir() {
                        Ok(directory) => directory,
                        Err(_) => return false,
                    };
                    let filename = download_filename(&url);
                    let path = unique_download_path(&directory, &filename);
                    let incognito = {
                        let state = download_app.state::<BrowserState>();
                        let tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
                        tabs.get(&download_label).map(|record| record.incognito).unwrap_or(false)
                    };
                    let id = Uuid::new_v4().to_string();
                    let record = DownloadRecord {
                        url: url.to_string(),
                        path: path.clone(),
                        incognito,
                        created_at: now_millis(),
                    };
                    download_app
                        .state::<BrowserState>()
                        .downloads
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .insert(id.clone(), record);
                    *destination = path.clone();
                    emit_download(
                        &download_app,
                        &id,
                        "started",
                        url.as_str(),
                        &filename,
                        "progressing",
                        &path,
                        None,
                        incognito,
                        0,
                    );
                }
                DownloadEvent::Finished { url, path, success } => {
                    let found = {
                        let state = download_app.state::<BrowserState>();
                        let mut downloads = state
                            .downloads
                            .lock()
                            .unwrap_or_else(|error| error.into_inner());
                        let found = downloads
                            .iter()
                            .filter(|(_, record)| record.url == url.as_str())
                            .max_by_key(|(_, record)| record.created_at)
                            .map(|(id, record)| (id.clone(), record.clone()));
                        if let Some((id, _)) = &found {
                            downloads.remove(id);
                        }
                        found
                    };
                    let (id, record) = found.unwrap_or_else(|| {
                        (
                            Uuid::new_v4().to_string(),
                            DownloadRecord {
                                url: url.to_string(),
                                path: path.clone().unwrap_or_default(),
                                incognito: false,
                                created_at: now_millis(),
                            },
                        )
                    });
                    let path = match path {
                        Some(path) => path,
                        None => record.path.clone(),
                    };
                    let filename = download_filename(&url);
                    let bytes = std::fs::metadata(&path).map(|metadata| metadata.len()).unwrap_or(0);
                    emit_download(
                        &download_app,
                        &id,
                        "finished",
                        url.as_str(),
                        &filename,
                        if success { "completed" } else { "interrupted" },
                        &path,
                        if success {
                            None
                        } else {
                            Some("Не удалось сохранить файл".to_string())
                        },
                        record.incognito,
                        bytes,
                    );
                }
                _ => {}
            }
            true
        })
        .on_permission_request(move |_webview, kind| {
            permission_response(&permission_app, &permission_label, kind)
        });

    let result = window.add_child(
        builder,
        LogicalPosition::new(x, y),
        LogicalSize::new(width, height),
    );
    match result {
        Ok(webview) => {
            let visibility = if active {
                webview.show().and_then(|()| webview.set_focus())
            } else {
                webview.hide()
            };
            if let Err(error) = visibility {
                let _ = webview.close();
                app.state::<BrowserState>()
                    .tabs
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .remove(&label);
                return Err(native_error(error));
            }
            Ok(())
        }
        Err(error) => {
            app.state::<BrowserState>()
                .tabs
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .remove(&label);
            Err(native_error(error))
        }
    }
}

#[tauri::command]
pub async fn destroy_browser_webview(app: AppHandle, label: String) -> Result<(), String> {
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(native_error)?;
    }
    app.state::<BrowserState>()
        .tabs
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .remove(&label);
    Ok(())
}

#[tauri::command]
pub async fn set_browser_webview_bounds(
    app: AppHandle,
    label: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let x = finite(x, true)?;
    let y = finite(y, true)?;
    let width = finite(width, false)?;
    let height = finite(height, false)?;
    let webview = get_webview(&app, &label)?;
    webview
        .set_position(LogicalPosition::new(x, y))
        .and_then(|()| webview.set_size(LogicalSize::new(width, height)))
        .map_err(native_error)
}

#[tauri::command]
pub async fn set_browser_webview_active(
    app: AppHandle,
    label: String,
    active: bool,
) -> Result<(), String> {
    let webview = get_webview(&app, &label)?;
    if active {
        webview.show().and_then(|()| webview.set_focus()).map_err(native_error)
    } else {
        webview.hide().map_err(native_error)
    }
}

#[tauri::command]
pub async fn navigate_browser_webview(
    app: AppHandle,
    label: String,
    url: String,
) -> Result<(), String> {
    let parsed = parse_http_url(&url)?;
    let webview = get_webview(&app, &label)?;
    webview.navigate(parsed.clone()).map_err(native_error)?;
    record_navigation(&app, &label, &parsed);
    Ok(())
}

#[tauri::command]
pub async fn reload_browser_webview(app: AppHandle, label: String) -> Result<(), String> {
    get_webview(&app, &label)?
        .reload()
        .map_err(native_error)
}

#[tauri::command]
pub async fn go_back_browser_webview(app: AppHandle, label: String) -> Result<(), String> {
    let can_go_back = {
        let state = app.state::<BrowserState>();
        let mut tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
        match tabs.get_mut(&label) {
            Some(record) if record.can_go_back() => {
                record.pending_move = Some(HistoryMove::Back);
                true
            }
            _ => false,
        }
    };
    if !can_go_back {
        return Ok(());
    }
    if let Err(error) = get_webview(&app, &label)?.eval("window.history.back()") {
        clear_pending_move(&app, &label);
        return Err(native_error(error));
    }
    Ok(())
}

#[tauri::command]
pub async fn go_forward_browser_webview(app: AppHandle, label: String) -> Result<(), String> {
    let can_go_forward = {
        let state = app.state::<BrowserState>();
        let mut tabs = state.tabs.lock().unwrap_or_else(|error| error.into_inner());
        match tabs.get_mut(&label) {
            Some(record) if record.can_go_forward() => {
                record.pending_move = Some(HistoryMove::Forward);
                true
            }
            _ => false,
        }
    };
    if !can_go_forward {
        return Ok(());
    }
    if let Err(error) = get_webview(&app, &label)?.eval("window.history.forward()") {
        clear_pending_move(&app, &label);
        return Err(native_error(error));
    }
    Ok(())
}

#[tauri::command]
pub async fn set_site_permissions(
    app: AppHandle,
    permissions: HashMap<String, HashMap<String, String>>,
) -> Result<HashMap<String, HashMap<String, String>>, String> {
    let clean = normalize_permissions(permissions);
    *app
        .state::<BrowserState>()
        .permissions
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = clean.clone();
    Ok(clean)
}

fn parse_reader_result(result: String) -> Result<serde_json::Value, String> {
    let mut value: serde_json::Value =
        serde_json::from_str(&result).map_err(|_| "Не удалось прочитать статью".to_string())?;
    // Some webview backends wrap evaluation results in an additional JSON
    // string. Accept that representation without evaluating any page HTML.
    if let Some(inner) = value.as_str().map(str::to_owned) {
        value = serde_json::from_str(&inner)
            .map_err(|_| "Не удалось прочитать статью".to_string())?;
    }
    let valid = value
        .get("blocks")
        .and_then(serde_json::Value::as_array)
        .map(|blocks| {
            blocks.iter().all(|block| {
                block.get("text").and_then(serde_json::Value::as_str).is_some()
            })
        })
        .unwrap_or(false);
    if !valid {
        return Err("Не удалось прочитать статью".to_string());
    }
    Ok(value)
}

#[tauri::command]
pub async fn reader_content(app: AppHandle, label: String) -> Result<serde_json::Value, String> {
    let webview = get_webview(&app, &label)?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    // `eval_with_callback` accepts an `Fn`, so the one-shot sender must be
    // taken through a mutex rather than moved out of the closure.
    let sender = Mutex::new(Some(sender));
    webview
        .eval_with_callback(READER_SCRIPT, move |result| {
            let pending = sender
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .take();
            if let Some(sender) = pending {
                let _ = sender.send(result);
            }
        })
        .map_err(native_error)?;
    let result = tokio::time::timeout(Duration::from_secs(15), receiver)
        .await
        .map_err(|_| "Время чтения статьи истекло".to_string())?
        .map_err(|_| "Вкладка закрылась во время чтения".to_string())?;
    parse_reader_result(result)
}

#[tauri::command]
pub async fn clear_incognito(app: AppHandle) -> Result<(), String> {
    let (webviews, directory) = {
        let state = app.state::<BrowserState>();
        let labels: Vec<String> = state
            .tabs
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .iter()
            .filter(|(_, record)| record.incognito)
            .map(|(label, _)| label.clone())
            .collect();
        let webviews = labels
            .iter()
            .filter_map(|label| app.get_webview(label))
            .collect::<Vec<_>>();
        (webviews, state.incognito_data_dir.clone())
    };
    let mut first_error = None;
    for webview in webviews {
        if let Err(error) = webview.clear_all_browsing_data() {
            if first_error.is_none() {
                first_error = Some(native_error(error));
            }
        }
        let _ = webview.close();
    }
    app.state::<BrowserState>()
        .tabs
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .retain(|_, record| !record.incognito);
    // WebKit and WebView2 complete clearing asynchronously. Give the native
    // process a chance to release the directory before removing it.
    tokio::time::sleep(Duration::from_millis(500)).await;
    match std::fs::remove_dir_all(&directory) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(native_error(error)),
    }
    if let Some(error) = first_error {
        return Err(error);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{download_filename, normalize_permissions, valid_label};
    use std::collections::HashMap;
    use url::Url;

    #[test]
    fn labels_are_safe_for_tauri_and_download_names_are_basenames() {
        assert!(valid_label("tab-123_abc"));
        assert!(!valid_label("../outside"));
        assert!(!valid_label(""));
        let url = Url::parse("https://example.com/files/report%20final.pdf").unwrap();
        assert_eq!(download_filename(&url), "report_20final.pdf");
    }

    #[test]
    fn permission_hosts_and_choices_are_normalized() {
        let input = HashMap::from([(
            "https://Example.com/path".to_string(),
            HashMap::from([
                ("camera".to_string(), "allow".to_string()),
                ("microphone".to_string(), "invalid".to_string()),
            ]),
        )]);
        let result = normalize_permissions(input);
        assert_eq!(result["example.com"]["camera"], "allow");
        assert!(!result["example.com"].contains_key("microphone"));
    }
}
