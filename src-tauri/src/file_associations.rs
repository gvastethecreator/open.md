use serde::Serialize;
use std::path::Path;
use std::process::Command;

/// Extensions the installer registers (`tauri.conf.json` fileAssociations).
/// Windows can also offer every supported type in the OS chooser; that list
/// comes from `src/format-parity.json` and is not claimed as the default.
#[cfg_attr(target_os = "windows", allow(dead_code))]
pub const ASSOCIATED_EXTENSIONS: &[&str] = &["md", "markdown", "txt"];

const FORMAT_PARITY: &str = include_str!("../../src/format-parity.json");
const WINDOWS_APP_NAME: &str = "open.md";
const WINDOWS_CAPABILITIES: &str = r"Software\open.md\Capabilities";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAssociationStatus {
    /// Overall status for registered Markdown/text types.
    pub status: &'static str,
    pub platform: &'static str,
    pub detail: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAssociationActionResult {
    pub outcome: &'static str,
    pub detail: String,
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
fn status_base(status: &'static str, detail: impl Into<String>) -> FileAssociationStatus {
    FileAssociationStatus {
        status,
        platform: current_platform(),
        detail: detail.into(),
        extensions: ASSOCIATED_EXTENSIONS
            .iter()
            .map(|ext| (*ext).to_string())
            .collect(),
    }
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
fn current_platform() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        "linux"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
    {
        "unknown"
    }
}

pub fn get_status() -> FileAssociationStatus {
    #[cfg(target_os = "windows")]
    {
        windows_status()
    }
    #[cfg(target_os = "macos")]
    {
        status_base(
            "unknown",
            "Packaged open.md registers Markdown and text for Open With. Use System Settings or Get Info to set the default app.",
        )
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        linux_status()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
    {
        status_base(
            "unavailable",
            "File associations are not supported on this platform.",
        )
    }
}

pub fn request_association() -> Result<FileAssociationActionResult, String> {
    #[cfg(target_os = "windows")]
    {
        windows_request()
    }
    #[cfg(target_os = "macos")]
    {
        macos_request()
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        linux_request()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
    {
        Err("File associations are not supported on this platform.".into())
    }
}

fn supported_file_types() -> &'static [(String, String)] {
    static TYPES: std::sync::OnceLock<Vec<(String, String)>> = std::sync::OnceLock::new();
    TYPES.get_or_init(|| {
        let parsed: serde_json::Value =
            serde_json::from_str(FORMAT_PARITY).unwrap_or(serde_json::Value::Null);
        let mut types = Vec::new();
        for (group, label) in [
            ("markdownExtensions", "Markdown"),
            ("plainTextExtensions", "Text"),
            ("imageExtensions", "Image"),
        ] {
            let Some(extensions) = parsed.get(group).and_then(|entry| entry.as_array()) else {
                continue;
            };
            for extension in extensions {
                let Some(extension) = extension.as_str() else {
                    continue;
                };
                if extension.is_empty()
                    || !extension
                        .chars()
                        .all(|character| character.is_ascii_alphanumeric())
                {
                    continue;
                }
                if types.iter().any(|(existing, _)| existing == extension) {
                    continue;
                }
                types.push((extension.to_string(), format!("{label} (.{extension})")));
            }
        }
        if types.is_empty() {
            types.push(("md".to_string(), "Markdown (.md)".to_string()));
        }
        types
    })
}

fn headline_status(markdown_is_default: bool, registered: bool) -> &'static str {
    if markdown_is_default {
        "default"
    } else if registered {
        "registered_not_default"
    } else {
        "unknown"
    }
}

fn command_executable(command: &str) -> Option<&str> {
    let command = command.trim();
    if let Some(rest) = command.strip_prefix('"') {
        let end = rest.find('"')?;
        let path = &rest[..end];
        return if path.is_empty() { None } else { Some(path) };
    }
    let token = command.split_whitespace().next()?;
    if token.is_empty() {
        None
    } else {
        Some(token)
    }
}

fn executable_is_openmd(path: &str) -> bool {
    let name = Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("");
    let lower = name.to_ascii_lowercase();
    lower == "open-md.exe" || lower == "open.md.exe"
}

#[cfg(target_os = "windows")]
fn windows_status() -> FileAssociationStatus {
    let types = supported_file_types();
    let extensions: Vec<String> = types
        .iter()
        .map(|(extension, _)| extension.clone())
        .collect();
    let mut markdown_is_default = false;
    let default_count = types
        .iter()
        .filter(|(extension, _)| {
            let is_default = extension_opens_with_openmd(extension);
            if extension == "md" {
                markdown_is_default = is_default;
            }
            is_default
        })
        .count();
    let registered = openmd_command_registered("md");
    let status = headline_status(markdown_is_default, registered);
    let detail = if markdown_is_default {
        format!(
            ".md opens with open.md. {default_count} of {} supported types do. The chooser can change the others.",
            types.len()
        )
    } else if registered {
        format!(
            ".md does not open with open.md. The chooser lists all {} supported types.",
            types.len()
        )
    } else {
        format!(
            ".md is not set to open.md. The button registers {} supported types and opens the Windows chooser.",
            types.len()
        )
    };
    FileAssociationStatus {
        status,
        platform: "windows",
        detail,
        extensions,
    }
}

#[cfg(target_os = "windows")]
fn windows_request() -> Result<FileAssociationActionResult, String> {
    // Register Open With for the running executable, then let Windows show the
    // per-type chooser. UserChoice is never written here.
    register_windows_file_types()?;
    match launch_windows_chooser() {
        Ok(()) => Ok(FileAssociationActionResult {
            outcome: "opened_settings",
            detail:
                "Choose .md and any other supported types. Windows applies only what you confirm."
                    .into(),
        }),
        Err(chooser_error) => {
            open_windows_default_apps().map_err(|settings_error| {
                format!("{chooser_error} Fallback settings also failed: {settings_error}")
            })?;
            Ok(FileAssociationActionResult {
                outcome: "opened_settings",
                detail: "Opened Windows Default apps. Choose open.md for .md and the other supported types.".into(),
            })
        }
    }
}

#[cfg(target_os = "windows")]
fn prog_id(extension: &str) -> String {
    format!("OpenMd.{extension}")
}

#[cfg(target_os = "windows")]
fn extension_opens_with_openmd(extension: &str) -> bool {
    user_choice_prog_id(extension).is_some_and(|chosen| class_command_is_openmd(&chosen))
}

#[cfg(target_os = "windows")]
fn user_choice_prog_id(extension: &str) -> Option<String> {
    let root = format!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.{extension}");
    registry_sz(
        root_user(),
        &format!(r"{root}\UserChoiceLatest\ProgId"),
        "ProgId",
    )
    .or_else(|| registry_sz(root_user(), &format!(r"{root}\UserChoiceLatest"), "ProgId"))
    .or_else(|| registry_sz(root_user(), &format!(r"{root}\UserChoice"), "ProgId"))
}

#[cfg(target_os = "windows")]
fn class_command_is_openmd(prog_id: &str) -> bool {
    let subkey = format!(r"Software\Classes\{prog_id}\shell\open\command");
    let command =
        registry_sz(root_user(), &subkey, "").or_else(|| registry_sz(root_machine(), &subkey, ""));
    command
        .as_deref()
        .and_then(command_executable)
        .is_some_and(executable_is_openmd)
}

#[cfg(target_os = "windows")]
fn openmd_command_registered(extension: &str) -> bool {
    class_command_is_openmd(&prog_id(extension))
}

#[cfg(target_os = "windows")]
fn register_windows_file_types() -> Result<(), String> {
    let executable =
        std::env::current_exe().map_err(|error| format!("Could not locate open.md: {error}"))?;
    let command = format!("\"{}\" \"%1\"", executable.display());
    let icon = format!("\"{}\",0", executable.display());
    registry_set_sz(
        root_user(),
        r"Software\RegisteredApplications",
        WINDOWS_APP_NAME,
        WINDOWS_CAPABILITIES,
    )?;
    registry_set_sz(
        root_user(),
        WINDOWS_CAPABILITIES,
        "ApplicationName",
        WINDOWS_APP_NAME,
    )?;
    registry_set_sz(
        root_user(),
        WINDOWS_CAPABILITIES,
        "ApplicationDescription",
        "Read and edit Markdown, text, and companion files",
    )?;
    registry_set_sz(root_user(), WINDOWS_CAPABILITIES, "ApplicationIcon", &icon)?;

    for (extension, description) in supported_file_types() {
        let prog_id = prog_id(&extension);
        registry_set_sz(
            root_user(),
            &format!(r"{WINDOWS_CAPABILITIES}\FileAssociations"),
            &format!(".{extension}"),
            &prog_id,
        )?;
        registry_set_sz(
            root_user(),
            &format!(r"Software\Classes\{prog_id}"),
            "",
            &description,
        )?;
        registry_set_sz(
            root_user(),
            &format!(r"Software\Classes\{prog_id}\DefaultIcon"),
            "",
            &icon,
        )?;
        registry_set_sz(
            root_user(),
            &format!(r"Software\Classes\{prog_id}\shell\open\command"),
            "",
            &command,
        )?;
        // Open With only. The default value of the extension is left alone.
        registry_set_sz(
            root_user(),
            &format!(r"Software\Classes\.{extension}\OpenWithProgids"),
            &prog_id,
            "",
        )?;
        registry_set_sz(
            root_user(),
            &format!(
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.{extension}\OpenWithProgids"
            ),
            &prog_id,
            "",
        )?;
    }

    unsafe {
        windows::Win32::UI::Shell::SHChangeNotify(
            windows::Win32::UI::Shell::SHCNE_ASSOCCHANGED,
            windows::Win32::UI::Shell::SHCNF_IDLIST,
            None,
            None,
        );
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn launch_windows_chooser() -> Result<(), String> {
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    std::thread::Builder::new()
        .name("open-md-associations".to_string())
        .spawn(move || {
            let _com = ComApartment::new();
            let result = unsafe { show_association_ui() };
            let _ = sender.send(result);
        })
        .map_err(|error| format!("Could not open the Windows file-type chooser: {error}"))?;
    receiver
        .recv()
        .map_err(|_| "The Windows file-type chooser closed unexpectedly.".to_string())?
}

#[cfg(target_os = "windows")]
unsafe fn association_ui(
) -> Result<windows::Win32::UI::Shell::IApplicationAssociationRegistrationUI, String> {
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
    use windows::Win32::UI::Shell::{
        ApplicationAssociationRegistrationUI, IApplicationAssociationRegistrationUI,
    };

    CoCreateInstance::<_, IApplicationAssociationRegistrationUI>(
        &ApplicationAssociationRegistrationUI,
        None,
        CLSCTX_INPROC_SERVER,
    )
    .map_err(|error| format!("Could not open the Windows file-type chooser: {error}"))
}

#[cfg(target_os = "windows")]
unsafe fn show_association_ui() -> Result<(), String> {
    use windows::core::HSTRING;

    association_ui()?
        .LaunchAdvancedAssociationUI(&HSTRING::from(WINDOWS_APP_NAME))
        .map_err(|error| format!("Could not open the Windows file-type chooser: {error}"))
}

#[cfg(target_os = "windows")]
struct ComApartment(bool);

#[cfg(target_os = "windows")]
impl ComApartment {
    fn new() -> Self {
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        Self(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok() })
    }
}

#[cfg(target_os = "windows")]
impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}

#[cfg(target_os = "windows")]
fn open_windows_default_apps() -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let status = Command::new("cmd")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "/C",
            "start",
            "",
            "ms-settings:defaultapps?registeredAppUser=open.md",
        ])
        .status()
        .map_err(|error| format!("Could not open Windows default-app settings: {error}"))?;
    if status.success() {
        return Ok(());
    }
    let fallback = Command::new("cmd")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["/C", "start", "", "ms-settings:defaultapps"])
        .status()
        .map_err(|error| format!("Could not open Windows default-app settings: {error}"))?;
    if fallback.success() {
        Ok(())
    } else {
        Err("Could not open Windows Default apps settings.".into())
    }
}

#[cfg(target_os = "windows")]
fn root_user() -> windows::Win32::System::Registry::HKEY {
    windows::Win32::System::Registry::HKEY_CURRENT_USER
}

#[cfg(target_os = "windows")]
fn root_machine() -> windows::Win32::System::Registry::HKEY {
    windows::Win32::System::Registry::HKEY_LOCAL_MACHINE
}

#[cfg(target_os = "windows")]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(target_os = "windows")]
fn registry_set_sz(
    root: windows::Win32::System::Registry::HKEY,
    subkey: &str,
    name: &str,
    value: &str,
) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegSetValueExW, HKEY, REG_SZ,
    };

    unsafe {
        let mut key = HKEY::default();
        let path = wide(subkey);
        RegCreateKeyW(root, PCWSTR(path.as_ptr()), &mut key)
            .ok()
            .map_err(|error| format!("Could not register open.md for file types: {error}"))?;
        let value_wide = wide(value);
        let name_wide = wide(name);
        let name_ptr = if name.is_empty() {
            PCWSTR::null()
        } else {
            PCWSTR(name_wide.as_ptr())
        };
        let bytes =
            std::slice::from_raw_parts(value_wide.as_ptr().cast::<u8>(), value_wide.len() * 2);
        let write = RegSetValueExW(key, name_ptr, Some(0), REG_SZ, Some(bytes));
        let _ = RegCloseKey(key);
        write
            .ok()
            .map_err(|error| format!("Could not register open.md for file types: {error}"))
    }
}

#[cfg(target_os = "windows")]
fn registry_sz(
    root: windows::Win32::System::Registry::HKEY,
    subkey: &str,
    name: &str,
) -> Option<String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};

    unsafe {
        let path = wide(subkey);
        let name_wide = wide(name);
        let name_ptr = if name.is_empty() {
            PCWSTR::null()
        } else {
            PCWSTR(name_wide.as_ptr())
        };
        let mut size = 0u32;
        if RegGetValueW(
            root,
            PCWSTR(path.as_ptr()),
            name_ptr,
            RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
            None,
            None,
            Some(&mut size),
        )
        .is_err()
            || size < 2
        {
            return None;
        }
        let mut buffer = vec![0u16; (size as usize / 2) + 1];
        let mut size = (buffer.len() * 2) as u32;
        if RegGetValueW(
            root,
            PCWSTR(path.as_ptr()),
            name_ptr,
            RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut size),
        )
        .is_err()
        {
            return None;
        }
        let length = buffer
            .iter()
            .position(|unit| *unit == 0)
            .unwrap_or(buffer.len());
        let text = String::from_utf16_lossy(&buffer[..length]);
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_request() -> Result<FileAssociationActionResult, String> {
    // Prefer System Settings when available (Ventura+); fall back to older pane id.
    let modern = Command::new("open")
        .args(["x-apple.systempreferences:com.apple.Preference.Default-Apps"])
        .status();
    if modern.map(|s| s.success()).unwrap_or(false) {
        return Ok(FileAssociationActionResult {
            outcome: "opened_settings",
            detail: "Opened System Settings. Set open.md as the default for Markdown and text."
                .into(),
        });
    }

    let fallback = Command::new("open")
        .args(["-b", "com.apple.systempreferences"])
        .status()
        .map_err(|error| format!("Could not open System Settings: {error}"))?;
    if !fallback.success() {
        return Err("Could not open System Settings for default apps.".into());
    }

    Ok(FileAssociationActionResult {
        outcome: "opened_settings",
        detail:
            "Opened System Settings. Use Get Info → Open with → Change All on a .md file if needed."
                .into(),
    })
}

#[cfg(all(unix, not(target_os = "macos")))]
fn desktop_file_candidates() -> Vec<&'static str> {
    // Tauri productName is "open.md"; packages may also emit identifier-based names.
    vec![
        "open.md.desktop",
        "open-md.desktop",
        "com.gvastethecreator.openmd.desktop",
    ]
}

#[cfg(all(unix, not(target_os = "macos")))]
fn query_default_desktop(mime: &str) -> Option<String> {
    let output = Command::new("xdg-mime")
        .args(["query", "default", mime])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let desktop = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if desktop.is_empty() {
        None
    } else {
        Some(desktop)
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn desktop_looks_like_openmd(desktop: &str) -> bool {
    let lower = desktop.to_ascii_lowercase();
    lower.contains("open.md") || lower.contains("open-md") || lower.contains("openmd")
}

#[cfg(all(unix, not(target_os = "macos")))]
fn linux_status() -> FileAssociationStatus {
    match query_default_desktop("text/markdown") {
        Some(desktop) if desktop_looks_like_openmd(&desktop) => status_base(
            "default",
            format!("Default for text/markdown is {desktop}."),
        ),
        Some(desktop) => status_base(
            "registered_not_default",
            format!("Default for text/markdown is {desktop}. Use Set as default to choose open.md."),
        ),
        None => status_base(
            "unknown",
            "Packaged installs register MIME types. xdg-mime was unavailable or returned no result.",
        ),
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn mime_defaults_match(desktop: &str, mime_types: &[&str]) -> bool {
    mime_types.iter().all(|mime| {
        query_default_desktop(mime)
            .map(|current| current.eq_ignore_ascii_case(desktop))
            .unwrap_or(false)
    })
}

#[cfg(all(unix, not(target_os = "macos")))]
fn try_set_linux_defaults(desktop: &str, mime_types: &[&str]) -> Result<(), String> {
    for mime in mime_types {
        let status = Command::new("xdg-mime")
            .args(["default", desktop, mime])
            .status()
            .map_err(|error| format!("Could not run xdg-mime: {error}"))?;
        if !status.success() {
            return Err(format!("xdg-mime exited with {status} for {desktop}"));
        }
    }
    if !mime_defaults_match(desktop, mime_types) {
        return Err(format!(
            "xdg-mime accepted {desktop} but it is not the active default (desktop entry may be missing)"
        ));
    }
    Ok(())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn linux_request() -> Result<FileAssociationActionResult, String> {
    let mime_types = ["text/markdown", "text/plain"];
    let mut last_error = String::from("xdg-mime is not available");

    for desktop in desktop_file_candidates() {
        match try_set_linux_defaults(desktop, &mime_types) {
            Ok(()) => {
                return Ok(FileAssociationActionResult {
                    outcome: "set_default",
                    detail: format!(
                        "Set {desktop} as the user default for Markdown and plain text."
                    ),
                });
            }
            Err(error) => last_error = error,
        }
    }

    // Fall back to opening a settings UI when present.
    for (command, args) in [
        ("gnome-control-center", &["default-applications"][..]),
        ("systemsettings", &["componentchooser"][..]),
        ("systemsettings5", &["componentchooser"][..]),
        ("xdg-open", &["applications:"][..]),
    ] {
        if Command::new(command).args(args).spawn().is_ok() {
            return Ok(FileAssociationActionResult {
                outcome: "opened_settings",
                detail: format!(
                    "Could not set defaults automatically ({last_error}). Opened system application settings."
                ),
            });
        }
    }

    Err(format!(
        "Could not set file associations ({last_error}). Install a packaged build so the .desktop file is available, then use your desktop's Default Applications settings."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supported_types_cover_markdown_text_and_images() {
        let types = supported_file_types();
        let extensions: Vec<&str> = types
            .iter()
            .map(|(extension, _)| extension.as_str())
            .collect();
        for extension in ["md", "markdown", "txt", "json", "png", "avif"] {
            assert!(extensions.contains(&extension), "{extension}");
        }
        assert!(types.iter().all(|(extension, _)| {
            extension
                .chars()
                .all(|character| character.is_ascii_alphanumeric())
        }));
    }

    #[test]
    fn markdown_default_is_the_headline_status() {
        assert_eq!(headline_status(true, false), "default");
        assert_eq!(headline_status(false, true), "registered_not_default");
        assert_eq!(headline_status(false, false), "unknown");
    }

    #[test]
    fn open_command_recognizes_packaged_and_dev_executables() {
        assert_eq!(
            command_executable(r#""C:\Program Files\open.md\open.md.exe" "%1""#),
            Some(r"C:\Program Files\open.md\open.md.exe")
        );
        assert!(executable_is_openmd(
            r"C:\Program Files\open.md\open.md.exe"
        ));
        assert!(executable_is_openmd(
            r"X:\open.md\src-tauri\target\debug\open-md.exe"
        ));
        assert!(!executable_is_openmd(r"C:\Windows\notepad.exe"));
    }

    #[test]
    fn status_reports_markdown_on_this_platform() {
        let status = get_status();
        assert!(!status.platform.is_empty());
        assert!(!status.status.is_empty());
        assert!(!status.detail.is_empty());
        assert!(status.extensions.iter().any(|extension| extension == "md"));
        if cfg!(windows) {
            assert!(status.extensions.iter().any(|extension| extension == "png"));
        } else {
            assert_eq!(status.extensions, vec!["md", "markdown", "txt"]);
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn registry_string_roundtrip_stays_under_the_self_test_key() {
        let subkey = r"Software\open.md\AssociationSelfTest";
        let _cleanup = DeleteSelfTest;
        registry_set_sz(root_user(), subkey, "ApplicationName", "open.md").expect("write");
        registry_set_sz(
            root_user(),
            &format!(r"{subkey}\command"),
            "",
            r#""C:\Program Files\open.md\open.md.exe" "%1""#,
        )
        .expect("command");
        assert_eq!(
            registry_sz(root_user(), subkey, "ApplicationName").as_deref(),
            Some("open.md")
        );
        assert_eq!(
            registry_sz(root_user(), &format!(r"{subkey}\command"), "").as_deref(),
            Some(r#""C:\Program Files\open.md\open.md.exe" "%1""#)
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_file_type_chooser_is_installed() {
        let _com = ComApartment::new();
        unsafe { association_ui() }.expect("Windows file-type chooser");
    }

    #[cfg(target_os = "windows")]
    struct DeleteSelfTest;

    #[cfg(target_os = "windows")]
    impl Drop for DeleteSelfTest {
        fn drop(&mut self) {
            use windows::core::PCWSTR;
            use windows::Win32::System::Registry::{RegDeleteTreeW, HKEY_CURRENT_USER};
            let path = wide(r"Software\open.md\AssociationSelfTest");
            unsafe {
                let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(path.as_ptr()));
            }
        }
    }
}
