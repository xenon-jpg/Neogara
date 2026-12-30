mod browser;
mod updater;

use browser::{
    clear_browsing_data, clear_incognito, create_browser_webview, destroy_browser_webview,
    go_back_browser_webview, go_forward_browser_webview, navigate_browser_webview,
    permission_capabilities, reader_content, reload_browser_webview, set_browser_webview_active,
    set_browser_webview_bounds, set_default_permissions, set_download_folder, set_page_zoom,
    set_site_permissions, toggle_browser_picture_in_picture,
};
use tauri::{AppHandle, Manager, Window};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use url::Url;

pub(crate) fn native_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub(crate) fn parse_http_url(value: &str) -> Result<Url, String> {
    let parsed = Url::parse(value).map_err(native_error)?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Neogara может открыть только HTTP и HTTPS ссылки".to_string());
    }
    Ok(parsed)
}

pub(crate) fn safe_filename(value: &str) -> String {
    let basename = value
        .rsplit(|character| character == '/' || character == '\\')
        .next()
        .unwrap_or("neogara-export.txt");
    let cleaned: String = basename
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '_' | '.' | '-') {
                character
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "neogara-export.txt".to_string()
    } else {
        cleaned
    }
}

#[tauri::command]
fn minimize_window(window: Window) -> Result<(), String> {
    window.minimize().map_err(native_error)
}

#[tauri::command]
fn maximize_window(window: Window) -> Result<(), String> {
    if window.is_maximized().map_err(native_error)? {
        window.unmaximize().map_err(native_error)
    } else {
        window.maximize().map_err(native_error)
    }
}

#[tauri::command]
fn close_window(window: Window) -> Result<(), String> {
    window.close().map_err(native_error)
}

#[tauri::command]
fn toggle_fullscreen_window(window: Window) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Полноэкранный режим доступен только из главного окна Neogara".to_string());
    }
    let fullscreen = window.is_fullscreen().map_err(native_error)?;
    window.set_fullscreen(!fullscreen).map_err(native_error)
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = parse_http_url(&url)?;
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(native_error)
}

#[tauri::command]
fn open_downloads_folder(app: AppHandle) -> Result<(), String> {
    let directory = app.state::<browser::BrowserState>().download_directory();
    std::fs::create_dir_all(&directory).map_err(native_error)?;
    app.opener()
        .open_path(directory.to_string_lossy().into_owned(), None::<&str>)
        .map_err(native_error)
}

#[tauri::command]
async fn save_text_file(
    app: AppHandle,
    window: Window,
    filename: String,
    content: String,
) -> Result<bool, String> {
    let filename = safe_filename(&filename);
    let extension = std::path::Path::new(&filename)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("txt")
        .to_string();
    let directory = app.state::<browser::BrowserState>().download_directory();
    let (sender, receiver) = tokio::sync::oneshot::channel();

    window
        .dialog()
        .file()
        .set_title("Сохранить файл")
        .set_directory(directory)
        .set_file_name(filename)
        .add_filter("Текстовые файлы", &[extension.as_str()])
        .save_file(move |file_path| {
            let result: Result<bool, String> = match file_path {
                Some(file_path) => file_path
                    .into_path()
                    .map_err(native_error)
                    .and_then(|path| {
                        std::fs::write(path, content)
                            .map(|()| true)
                            .map_err(native_error)
                    }),
                None => Ok(false),
            };
            let _ = sender.send(result);
        });

    receiver
        .await
        .map_err(|_| "Не удалось получить результат диалога сохранения".to_string())?
}

#[tauri::command]
async fn choose_download_folder(
    app: AppHandle,
    window: Window,
) -> Result<Option<String>, String> {
    let directory = app.state::<browser::BrowserState>().download_directory();
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_title("Выбрать папку загрузок")
        .set_directory(directory)
        .pick_folder(move |file_path| {
            let result: Result<Option<String>, String> = match file_path {
                Some(file_path) => file_path
                    .into_path()
                    .map(|path| Some(path.to_string_lossy().into_owned()))
                    .map_err(native_error),
                None => Ok(None),
            };
            let _ = sender.send(result);
        });
    let result = receiver
        .await
        .map_err(|_| "Не удалось получить результат диалога выбора папки".to_string())?;
    result
}

/// Thin command wrappers over `updater::*_impl`. The `#[tauri::command]`
/// glue (`__cmd__*`) must live in this module: wrappers generated inside the
/// `updater` submodule are not visible to `generate_handler!` here.
#[tauri::command]
async fn set_update_policy(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, updater::UpdateRuntime>,
    policy: String,
) -> Result<(), String> {
    updater::set_update_policy_impl(&app, &runtime, &policy).await;
    Ok(())
}

#[tauri::command]
fn check_for_updates_now(app: tauri::AppHandle) -> Result<(), String> {
    updater::check_for_updates_now_impl(app)
}

#[tauri::command]
async fn download_update(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, updater::UpdateRuntime>,
) -> Result<bool, String> {
    updater::download_update_impl(&app, &runtime).await
}

#[tauri::command]
fn apply_update(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, updater::UpdateRuntime>,
) -> Result<bool, String> {
    updater::apply_update_impl(&app, &runtime)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let state = browser::BrowserState::new(&handle)
                .map_err(|error| -> Box<dyn std::error::Error> { error.into() })?;
            app.manage(state);
            updater::spawn_auto_update(&handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            minimize_window,
            maximize_window,
            close_window,
            toggle_fullscreen_window,
            open_external,
            open_downloads_folder,
            save_text_file,
            choose_download_folder,
            create_browser_webview,
            destroy_browser_webview,
            set_browser_webview_bounds,
            set_browser_webview_active,
            navigate_browser_webview,
            reload_browser_webview,
            go_back_browser_webview,
            go_forward_browser_webview,
            set_site_permissions,
            set_default_permissions,
            permission_capabilities,
            set_page_zoom,
            set_download_folder,
            reader_content,
            toggle_browser_picture_in_picture,
            clear_browsing_data,
            clear_incognito,
            set_update_policy,
            check_for_updates_now,
            download_update,
            apply_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Neogara")
        // Install-on-quit parity with the Electron shell: a downloaded update
        // is applied while the app exits instead of mid-session.
        .run(|app_handle, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if updater::install_pending_on_exit(app_handle) {
                    api.prevent_exit();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{parse_http_url, safe_filename};

    #[test]
    fn export_names_cannot_escape_the_download_directory() {
        assert_eq!(safe_filename("bookmarks.json"), "bookmarks.json");
        assert_eq!(safe_filename("../bookmarks.json"), "bookmarks.json");
        assert_eq!(safe_filename("..\\bookmarks.json"), "bookmarks.json");
        assert_eq!(safe_filename("а б.txt"), "___.txt");
        assert_eq!(safe_filename(".."), "neogara-export.txt");
    }

    #[test]
    fn empty_export_names_have_a_safe_default() {
        assert_eq!(safe_filename(""), "neogara-export.txt");
        assert_eq!(safe_filename("///"), "neogara-export.txt");
    }

    #[test]
    fn only_http_and_https_urls_are_accepted() {
        assert!(parse_http_url("https://example.com/").is_ok());
        assert!(parse_http_url("file:///etc/passwd").is_err());
        assert!(parse_http_url("javascript:alert(1)").is_err());
    }
}
