use crate::config::{Config, IAppProxyRule};
use anyhow::{Context as _, Result};
use clash_verge_logging::{Type, logging};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Instant;

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
pub struct AppProxyRuleStats {
    pub rule_id: String,
    pub rx_speed: u64,
    pub tx_speed: u64,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub connections: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
pub struct AppProxyStatus {
    pub running: bool,
    pub enabled: bool,
    pub loaded: bool,
    pub proxy_port: u16,
    pub total_rx_speed: u64,
    pub total_tx_speed: u64,
    pub total_rx_bytes: u64,
    pub total_tx_bytes: u64,
    pub total_connections: u32,
    pub error: Option<String>,
    pub rule_stats: Vec<AppProxyRuleStats>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
pub struct RunningProcessInfo {
    pub pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
}

#[cfg(windows)]
mod win_impl {
    use super::*;
    use std::ffi::{CString, c_char, c_void};
    use std::os::windows::ffi::OsStrExt as _;
    use std::path::PathBuf;
    use windows_sys::Win32::Foundation::{CloseHandle, FALSE, HMODULE, MAX_PATH};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW, SetDllDirectoryW};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW};

    const PB_FLOWS_MAX: usize = 400;
    const PROXY_TYPE_SOCKS5: i32 = 1;
    const RULE_ACTION_PROXY: i32 = 0;
    const RULE_ACTION_DIRECT: i32 = 1;
    const RULE_ACTION_BLOCK: i32 = 2;
    const RULE_PROTOCOL_TCP: i32 = 0;
    const RULE_PROTOCOL_UDP: i32 = 1;
    const RULE_PROTOCOL_BOTH: i32 = 2;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct PbFlow {
        id: u64,
        pid: u32,
        proxy_config_id: u32,
        rule_id: u32,
        age_ms: u32,
        sent: u64,
        received: u64,
        port: u16,
        is_udp: u8,
        is_ipv6: u8,
        dest: [u8; 16],
        name: [u8; 40],
        host: [u8; 64],
    }

    impl Default for PbFlow {
        fn default() -> Self {
            unsafe { std::mem::zeroed() }
        }
    }

    type FnAddProxyConfig = unsafe extern "C" fn(i32, *const c_char, u16, *const c_char, *const c_char, i32) -> u32;
    type FnEditProxyConfig = unsafe extern "C" fn(u32, i32, *const c_char, u16, *const c_char, *const c_char, i32) -> i32;
    type FnAddRule =
        unsafe extern "C" fn(*const c_char, *const c_char, *const c_char, *const c_char, i32, i32, u32, i32) -> u32;
    type FnDeleteRule = unsafe extern "C" fn(u32) -> i32;
    type FnGetFlows = unsafe extern "C" fn(*mut PbFlow, u32) -> u32;
    type FnSetEnabled = unsafe extern "C" fn(i32);
    type FnStart = unsafe extern "C" fn() -> i32;
    type FnStop = unsafe extern "C" fn() -> i32;

    struct ProxyBridgeApi {
        _module: HMODULE,
        add_proxy_config: FnAddProxyConfig,
        edit_proxy_config: FnEditProxyConfig,
        add_rule: FnAddRule,
        delete_rule: FnDeleteRule,
        get_flows: FnGetFlows,
        set_enabled: FnSetEnabled,
        start: FnStart,
        stop: FnStop,
    }

    // SAFETY: The DLL functions are thread-safe or guarded by our Mutex.
    unsafe impl Send for ProxyBridgeApi {}
    unsafe impl Sync for ProxyBridgeApi {}

    fn to_wide_null(s: &std::ffi::OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn resolve_dll_dir() -> Result<PathBuf> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(res_dir) = crate::utils::dirs::app_resources_dir() {
            candidates.push(res_dir);
        }
        if let Ok(exe) = std::env::current_exe()
            && let Some(parent) = exe.parent()
        {
            candidates.push(parent.join("resources"));
            candidates.push(parent.to_path_buf());
        }
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));

        for dir in &candidates {
            if dir.join("ProxyBridgeCore.dll").exists() {
                return Ok(dir.clone());
            }
        }
        Err(anyhow::anyhow!(
            "未找到 ProxyBridgeCore.dll，已搜索路径: {:?}",
            candidates
        ))
    }

    unsafe fn get_proc<T>(module: HMODULE, name: &[u8]) -> Result<T> {
        let sym = unsafe { GetProcAddress(module, name.as_ptr()) };
        if sym.is_none() {
            let label = String::from_utf8_lossy(name);
            return Err(anyhow::anyhow!("ProxyBridgeCore.dll 缺少导出符号: {label}"));
        }
        Ok(unsafe { std::mem::transmute_copy::<*const c_void, T>(&(sym.unwrap() as *const c_void)) })
    }

    impl ProxyBridgeApi {
        fn load() -> Result<Self> {
            let dir = resolve_dll_dir()?;
            let dll_path = dir.join("ProxyBridgeCore.dll");
            let dir_w = to_wide_null(dir.as_os_str());
            let dll_w = to_wide_null(dll_path.as_os_str());

            unsafe {
                let _ = SetDllDirectoryW(dir_w.as_ptr());
                let module = LoadLibraryW(dll_w.as_ptr());
                let _ = SetDllDirectoryW(std::ptr::null());
                if module.is_null() {
                    return Err(anyhow::anyhow!(
                        "加载 ProxyBridgeCore.dll 失败 ({})",
                        dll_path.display()
                    ));
                }

                Ok(Self {
                    _module: module,
                    add_proxy_config: get_proc(module, b"ProxyBridge_AddProxyConfig\0")?,
                    edit_proxy_config: get_proc(module, b"ProxyBridge_EditProxyConfig\0")?,
                    add_rule: get_proc(module, b"ProxyBridge_AddRule\0")?,
                    delete_rule: get_proc(module, b"ProxyBridge_DeleteRule\0")?,
                    get_flows: get_proc(module, b"ProxyBridge_GetFlows\0")?,
                    set_enabled: get_proc(module, b"ProxyBridge_SetEnabled\0")?,
                    start: get_proc(module, b"ProxyBridge_Start\0")?,
                    stop: get_proc(module, b"ProxyBridge_Stop\0")?,
                })
            }
        }
    }

    #[derive(Default)]
    struct RuntimeState {
        api: Option<ProxyBridgeApi>,
        running: bool,
        enabled: bool,
        proxy_config_id: Option<u32>,
        proxy_port: u16,
        bypass_rule_ids: Vec<u32>,
        // ui_rule_id <-> pb_rule_id
        ui_to_pb_rule: HashMap<String, u32>,
        pb_to_ui_rule: HashMap<u32, String>,
        last_error: Option<String>,
        // flow tracking for speed & totals
        last_sample_at: Option<Instant>,
        active_flows: HashMap<u64, (String, u64, u64)>, // flow_id -> (ui_rule_id, rx, tx)
        archived_rule_totals: HashMap<String, (u64, u64)>, // ui_rule_id -> (rx, tx)
        last_rule_totals: HashMap<String, (u64, u64)>,     // ui_rule_id -> (rx, tx)
    }

    pub struct AppProxyManager {
        state: Mutex<RuntimeState>,
    }

    impl AppProxyManager {
        pub fn global() -> &'static Self {
            static INSTANCE: OnceLock<AppProxyManager> = OnceLock::new();
            INSTANCE.get_or_init(|| Self {
                state: Mutex::new(RuntimeState::default()),
            })
        }

        fn ensure_api_locked(state: &mut RuntimeState) -> Result<()> {
            if state.api.is_none() {
                let api = ProxyBridgeApi::load()?;
                state.api = Some(api);
            }
            Ok(())
        }

        fn clear_all_rules_locked(state: &mut RuntimeState) {
            let Some(api) = state.api.as_ref() else {
                return;
            };
            for id in state.bypass_rule_ids.drain(..) {
                unsafe {
                    (api.delete_rule)(id);
                }
            }
            for (_, pb_id) in state.ui_to_pb_rule.drain() {
                unsafe {
                    (api.delete_rule)(pb_id);
                }
            }
            state.pb_to_ui_rule.clear();
        }

        fn sync_rules_locked(state: &mut RuntimeState, rules: &[IAppProxyRule], proxy_port: u16) -> Result<()> {
            Self::ensure_api_locked(state)?;
            Self::clear_all_rules_locked(state);
            let existing_cfg_id = state.proxy_config_id;
            let host_c = CString::new("127.0.0.1")?;
            let empty_c = CString::new("")?;
            let star_c = CString::new("*")?;

            let cfg_id = {
                let api = state.api.as_ref().context("ProxyBridge API unavailable")?;
                if let Some(cfg_id) = existing_cfg_id {
                    unsafe {
                        (api.edit_proxy_config)(
                            cfg_id,
                            PROXY_TYPE_SOCKS5,
                            host_c.as_ptr(),
                            proxy_port,
                            empty_c.as_ptr(),
                            empty_c.as_ptr(),
                            1,
                        );
                    }
                    cfg_id
                } else {
                    let cfg_id = unsafe {
                        (api.add_proxy_config)(
                            PROXY_TYPE_SOCKS5,
                            host_c.as_ptr(),
                            proxy_port,
                            empty_c.as_ptr(),
                            empty_c.as_ptr(),
                            1,
                        )
                    };
                    if cfg_id == 0 {
                        return Err(anyhow::anyhow!("ProxyBridge_AddProxyConfig 失败"));
                    }
                    cfg_id
                }
            };
            state.proxy_config_id = Some(cfg_id);
            state.proxy_port = proxy_port;

            // Prevent proxy loops by allowing Clash cores and Verge itself direct access.
            let mut new_bypass_ids = Vec::new();
            let mut new_ui_to_pb = HashMap::new();
            let mut new_pb_to_ui = HashMap::new();
            {
                let api = state.api.as_ref().context("ProxyBridge API unavailable")?;
                for bypass_proc in [
                    "verge-mihomo.exe",
                    "verge-mihomo-alpha.exe",
                    "clash-verge.exe",
                    "clash-verge-service.exe",
                ] {
                    if let Ok(proc_c) = CString::new(bypass_proc) {
                        let id = unsafe {
                            (api.add_rule)(
                                proc_c.as_ptr(),
                                star_c.as_ptr(),
                                star_c.as_ptr(),
                                empty_c.as_ptr(),
                                RULE_PROTOCOL_BOTH,
                                RULE_ACTION_DIRECT,
                                0,
                                1,
                            )
                        };
                        if id != 0 {
                            new_bypass_ids.push(id);
                        }
                    }
                }

                for rule in rules {
                    if !rule.enabled {
                        continue;
                    }
                    let proc_name = rule.process_name.trim();
                    if proc_name.is_empty() {
                        continue;
                    }
                    let Ok(proc_c) = CString::new(proc_name) else {
                        continue;
                    };
                    let action = match rule.action.to_uppercase().as_str() {
                        "DIRECT" => RULE_ACTION_DIRECT,
                        "BLOCK" => RULE_ACTION_BLOCK,
                        _ => RULE_ACTION_PROXY,
                    };
                    let protocol = match rule.protocol.to_uppercase().as_str() {
                        "TCP" => RULE_PROTOCOL_TCP,
                        "UDP" => RULE_PROTOCOL_UDP,
                        _ => RULE_PROTOCOL_BOTH,
                    };
                    let pb_id = unsafe {
                        (api.add_rule)(
                            proc_c.as_ptr(),
                            star_c.as_ptr(),
                            star_c.as_ptr(),
                            empty_c.as_ptr(),
                            protocol,
                            action,
                            if action == RULE_ACTION_PROXY { cfg_id } else { 0 },
                            0,
                        )
                    };
                    if pb_id != 0 {
                        let ui_id = rule.id.to_string();
                        new_ui_to_pb.insert(ui_id.clone(), pb_id);
                        new_pb_to_ui.insert(pb_id, ui_id);
                    }
                }
            }
            state.bypass_rule_ids = new_bypass_ids;
            state.ui_to_pb_rule = new_ui_to_pb;
            state.pb_to_ui_rule = new_pb_to_ui;

            Ok(())
        }

        pub async fn sync_from_config(&self) -> Result<()> {
            let verge = (*Config::verge().await.latest_arc()).clone();
            let enabled = verge.enable_app_proxy.unwrap_or(false);
            let rules = verge.app_proxy_rules.unwrap_or_default();
            let proxy_port = verge.verge_mixed_port.unwrap_or(7897);

            let mut state = self.state.lock();
            state.enabled = enabled;
            if !enabled {
                if state.running
                    && let Some(api) = state.api.as_ref()
                {
                    unsafe {
                        (api.set_enabled)(0);
                        (api.stop)();
                    }
                }
                state.running = false;
                state.last_error = None;
                return Ok(());
            }

            if let Err(err) = Self::sync_rules_locked(&mut state, &rules, proxy_port) {
                state.last_error = Some(format!("{err:#}"));
                return Err(err);
            }

            if let Some(api) = state.api.as_ref() {
                unsafe {
                    (api.set_enabled)(1);
                }
                if !state.running {
                    let ok = unsafe { (api.start)() };
                    if ok == 0 {
                        let msg = "ProxyBridge_Start 启动失败（请确认以管理员权限运行或已安装 WinDivert 驱动）";
                        state.last_error = Some(msg.to_string());
                        return Err(anyhow::anyhow!(msg));
                    }
                    state.running = true;
                }
            }
            state.last_error = None;
            logging!(info, Type::System, "ProxyBridge 应用代理已同步，规则数: {}", rules.len());
            Ok(())
        }

        pub fn stop(&self) {
            let mut state = self.state.lock();
            if state.running
                && let Some(api) = state.api.as_ref()
            {
                unsafe {
                    (api.set_enabled)(0);
                    (api.stop)();
                }
                logging!(info, Type::System, "ProxyBridge 应用代理已停止");
            }
            state.running = false;
            state.enabled = false;
        }

        pub async fn poll_status(&self) -> AppProxyStatus {
            let verge = (*Config::verge().await.latest_arc()).clone();
            let rules = verge.app_proxy_rules.unwrap_or_default();
            let proxy_port = verge.verge_mixed_port.unwrap_or(7897);

            let mut state = self.state.lock();
            let now = Instant::now();
            let dt = state
                .last_sample_at
                .map(|t| now.duration_since(t).as_secs_f64().max(0.2))
                .unwrap_or(1.0);
            state.last_sample_at = Some(now);

            let mut live_by_rule: HashMap<String, (u64, u64, u32)> = HashMap::new();

            if state.running
                && let Some(api) = state.api.as_ref()
            {
                let mut flows = vec![PbFlow::default(); PB_FLOWS_MAX];
                let count = unsafe { (api.get_flows)(flows.as_mut_ptr(), PB_FLOWS_MAX as u32) } as usize;
                let count = count.min(PB_FLOWS_MAX);

                let mut seen_ids = std::collections::HashSet::with_capacity(count);
                for flow in &flows[..count] {
                    seen_ids.insert(flow.id);
                    if let Some(ui_id) = state.pb_to_ui_rule.get(&flow.rule_id).cloned() {
                        state
                            .active_flows
                            .insert(flow.id, (ui_id.clone(), flow.received, flow.sent));
                        let entry = live_by_rule.entry(ui_id).or_insert((0, 0, 0));
                        entry.0 = entry.0.saturating_add(flow.received);
                        entry.1 = entry.1.saturating_add(flow.sent);
                        entry.2 = entry.2.saturating_add(1);
                    }
                }

                // Archive flows that disappeared since last poll so totals remain monotonic.
                let vanished: Vec<u64> = state
                    .active_flows
                    .keys()
                    .copied()
                    .filter(|id| !seen_ids.contains(id))
                    .collect();
                for fid in vanished {
                    if let Some((ui_id, rx, tx)) = state.active_flows.remove(&fid) {
                        let arch = state.archived_rule_totals.entry(ui_id).or_insert((0, 0));
                        arch.0 = arch.0.saturating_add(rx);
                        arch.1 = arch.1.saturating_add(tx);
                    }
                }
            }

            let mut rule_stats = Vec::with_capacity(rules.len());
            let mut total_rx_speed = 0u64;
            let mut total_tx_speed = 0u64;
            let mut total_rx_bytes = 0u64;
            let mut total_tx_bytes = 0u64;
            let mut total_connections = 0u32;

            for rule in &rules {
                let ui_id = rule.id.to_string();
                let (live_rx, live_tx, conns) = live_by_rule.get(&ui_id).copied().unwrap_or((0, 0, 0));
                let (arch_rx, arch_tx) = state.archived_rule_totals.get(&ui_id).copied().unwrap_or((0, 0));
                let cur_rx = arch_rx.saturating_add(live_rx);
                let cur_tx = arch_tx.saturating_add(live_tx);

                let (prev_rx, prev_tx) = state.last_rule_totals.get(&ui_id).copied().unwrap_or((cur_rx, cur_tx));
                let rx_speed = ((cur_rx.saturating_sub(prev_rx) as f64) / dt) as u64;
                let tx_speed = ((cur_tx.saturating_sub(prev_tx) as f64) / dt) as u64;
                state.last_rule_totals.insert(ui_id.clone(), (cur_rx, cur_tx));

                total_rx_speed = total_rx_speed.saturating_add(rx_speed);
                total_tx_speed = total_tx_speed.saturating_add(tx_speed);
                total_rx_bytes = total_rx_bytes.saturating_add(cur_rx);
                total_tx_bytes = total_tx_bytes.saturating_add(cur_tx);
                total_connections = total_connections.saturating_add(conns);

                rule_stats.push(AppProxyRuleStats {
                    rule_id: ui_id,
                    rx_speed,
                    tx_speed,
                    rx_bytes: cur_rx,
                    tx_bytes: cur_tx,
                    connections: conns,
                });
            }

            AppProxyStatus {
                running: state.running,
                enabled: state.enabled,
                loaded: state.api.is_some(),
                proxy_port,
                total_rx_speed,
                total_tx_speed,
                total_rx_bytes,
                total_tx_bytes,
                total_connections,
                error: state.last_error.clone(),
                rule_stats,
            }
        }
    }

    pub fn list_running_processes() -> Result<Vec<RunningProcessInfo>> {
        let mut map: HashMap<String, RunningProcessInfo> = HashMap::new();
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot.is_null() || snapshot as isize == -1 {
                return Err(anyhow::anyhow!("CreateToolhelp32Snapshot 失败"));
            }

            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

            if Process32FirstW(snapshot, &mut entry) != FALSE {
                loop {
                    let len = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                    if !name.is_empty() && entry.th32ProcessID > 4 {
                        let key = name.to_lowercase();
                        map.entry(key).or_insert_with(|| {
                            let mut exe_path = None;
                            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID);
                            if !h.is_null() {
                                let mut buf = [0u16; MAX_PATH as usize * 2];
                                let mut size = buf.len() as u32;
                                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut size) != FALSE {
                                    exe_path = Some(String::from_utf16_lossy(&buf[..size as usize]));
                                }
                                CloseHandle(h);
                            }
                            RunningProcessInfo {
                                pid: entry.th32ProcessID,
                                name,
                                exe_path,
                            }
                        });
                    }
                    if Process32NextW(snapshot, &mut entry) == FALSE {
                        break;
                    }
                }
            }
            CloseHandle(snapshot);
        }

        let mut list: Vec<RunningProcessInfo> = map.into_values().collect();
        list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(list)
    }
}

#[cfg(not(windows))]
mod win_impl {
    use super::*;

    pub struct AppProxyManager;

    impl AppProxyManager {
        pub fn global() -> &'static Self {
            static INSTANCE: OnceLock<AppProxyManager> = OnceLock::new();
            INSTANCE.get_or_init(|| Self)
        }

        pub async fn sync_from_config(&self) -> Result<()> {
            Err(anyhow::anyhow!("ProxyBridge 应用代理仅支持 Windows 平台"))
        }

        pub fn stop(&self) {}

        pub async fn poll_status(&self) -> AppProxyStatus {
            AppProxyStatus::default()
        }
    }

    pub fn list_running_processes() -> Result<Vec<RunningProcessInfo>> {
        Ok(Vec::new())
    }
}

pub use win_impl::{AppProxyManager, list_running_processes};
