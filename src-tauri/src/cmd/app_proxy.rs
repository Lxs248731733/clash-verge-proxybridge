use super::{CmdResult, StringifyErr as _};
use crate::{
    config::{IAppProxyRule, IVerge},
    core::app_proxy::{AppProxyManager, AppProxyStatus, RunningProcessInfo, list_running_processes},
    feat,
};

#[tauri::command]
#[specta::specta]
pub async fn get_app_proxy_status() -> CmdResult<AppProxyStatus> {
    Ok(AppProxyManager::global().poll_status().await)
}

#[tauri::command]
#[specta::specta]
pub async fn set_app_proxy_enabled(enabled: bool) -> CmdResult<AppProxyStatus> {
    let patch = IVerge {
        enable_app_proxy: Some(enabled),
        ..Default::default()
    };
    feat::patch_verge(&patch, false).await.stringify_err()?;
    AppProxyManager::global().sync_from_config().await.stringify_err()?;
    Ok(AppProxyManager::global().poll_status().await)
}

#[tauri::command]
#[specta::specta]
pub async fn save_app_proxy_rules(rules: Vec<IAppProxyRule>) -> CmdResult<AppProxyStatus> {
    let patch = IVerge {
        app_proxy_rules: Some(rules),
        ..Default::default()
    };
    feat::patch_verge(&patch, false).await.stringify_err()?;
    AppProxyManager::global().sync_from_config().await.stringify_err()?;
    Ok(AppProxyManager::global().poll_status().await)
}

#[tauri::command]
#[specta::specta]
pub async fn get_running_processes() -> CmdResult<Vec<RunningProcessInfo>> {
    tokio::task::spawn_blocking(list_running_processes)
        .await
        .map_err(|e| crate::cmd::CommandFailure::plain(e.to_string()))?
        .stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn set_app_proxy_osd(global_osd: Option<bool>, window_osd: Option<bool>) -> CmdResult {
    let patch = IVerge {
        app_proxy_global_osd: global_osd,
        app_proxy_window_osd: window_osd,
        ..Default::default()
    };
    feat::patch_verge(&patch, false).await.stringify_err()
}
