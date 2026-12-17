mod js_engine;
mod store;

use aes::Aes128;
use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, Method, StatusCode},
    response::Response,
    routing::get,
    Router,
};
use cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::File,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State as TauriState};
use tower_http::cors::{Any, CorsLayer};
use url::Url;

type Aes128CbcDec = cbc::Decryptor<Aes128>;

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

fn resolve_origin(
    origins: &Arc<Mutex<HashMap<String, String>>>,
    code: &str,
    target: &Url,
) -> Option<String> {
    let val = origins
        .lock()
        .ok()
        .and_then(|map| map.get(&code.to_ascii_lowercase()).cloned())?;
    if val == "self" {
        return target.host_str().map(|host| format!("https://{}", host));
    }
    if val.is_empty() {
        return None;
    }
    Some(val)
}

#[derive(Clone)]
struct AppState {
    client: reqwest::Client,
    proxy_base: String,
    dl_cancel: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    origins: Arc<Mutex<HashMap<String, String>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    id: String,
    file_name: String,
    downloaded_bytes: u64,
    total_bytes: u64,
    percent: f64,
    status: String,
    path: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadReq {
    id: String,
    url: String,
    source: Option<String>,
    file_name: String,
    is_hls: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadRes {
    path: String,
    file_name: String,
    mime_type: String,
    needs_android_save: bool,
}

#[derive(Deserialize)]
struct FetchReq {
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    timeout_ms: Option<u64>,
}

#[derive(Serialize)]
struct FetchRes {
    ok: bool,
    status: u16,
    url: String,
    headers: HashMap<String, String>,
    body: String,
}

#[tauri::command]
fn get_proxy_base(state: TauriState<'_, Arc<AppState>>) -> String {
    state.proxy_base.clone()
}

fn apply_origins_map(origins_lock: &Arc<Mutex<HashMap<String, String>>>, origins: HashMap<String, String>) {
    if let Ok(mut guard) = origins_lock.lock() {
        for (k, v) in origins {
            let low = k.to_ascii_lowercase();
            let trimmed = v.trim();
            if trimmed == "self" {
                guard.insert(low, "self".to_string());
            } else if let Ok(u) = Url::parse(trimmed) {
                if u.scheme() == "http" || u.scheme() == "https" {
                    if let Some(host) = u.host_str() {
                        guard.insert(low, format!("{}://{}", u.scheme(), host));
                    }
                }
            }
        }
    }
}

#[tauri::command]
fn set_source_origins(
    state: TauriState<'_, Arc<AppState>>,
    origins: HashMap<String, String>,
) -> Result<(), String> {
    apply_origins_map(&state.origins, origins);
    Ok(())
}

fn store_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|d| d.join("lustwave_store"))
        .map_err(|e| format!("app_data_dir error: {}", e))
}

fn annotate_video_streams(proxy_base: &str, val: &mut serde_json::Value) {
    let Some(streams) = val.get_mut("streams").and_then(|s| s.as_array_mut()) else {
        return;
    };
    for s in streams.iter_mut() {
        let code = s
            .get("source")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let raw_url = s
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let needs_proxy = s
            .get("needsProxy")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let playback_url = if needs_proxy {
            make_proxy_url(proxy_base, &code, &raw_url)
        } else {
            raw_url
        };
        if let Some(obj) = s.as_object_mut() {
            obj.insert(
                "playbackUrl".to_string(),
                serde_json::Value::String(playback_url),
            );
            if let Some(subs) = obj.get_mut("subtitles").and_then(|v| v.as_array_mut()) {
                for sub in subs.iter_mut() {
                    let sub_url = sub
                        .get("url")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let fmt = sub.get("format").and_then(|v| v.as_str()).unwrap_or("");
                    let sub_needs_proxy = fmt != "ass" || needs_proxy;
                    let sub_play = if sub_needs_proxy {
                        make_proxy_url(proxy_base, &code, &sub_url)
                    } else {
                        sub_url
                    };
                    if let Some(sub_obj) = sub.as_object_mut() {
                        sub_obj.insert(
                            "needsProxy".to_string(),
                            serde_json::Value::Bool(sub_needs_proxy),
                        );
                        sub_obj.insert(
                            "playbackUrl".to_string(),
                            serde_json::Value::String(sub_play),
                        );
                    }
                }
            }
        }
    }
}

#[tauri::command]
fn ext_get_state(app: AppHandle) -> Result<store::StoreSnapshot, String> {
    let dir = store_root(&app)?;
    Ok(store::snapshot(&dir))
}

#[tauri::command]
async fn ext_fetch_registry(
    state: TauriState<'_, Arc<AppState>>,
    url: Option<String>,
) -> Result<Vec<store::RegistryRepoEntry>, String> {
    store::fetch_registry_index(&state.client, url.as_deref()).await
}

#[tauri::command]
async fn ext_add_repo(
    app: AppHandle,
    state: TauriState<'_, Arc<AppState>>,
    url: String,
) -> Result<(store::StoredRepo, store::StoreSnapshot), String> {
    let dir = store_root(&app)?;
    store::add_or_refresh_repo(&state.client, &dir, &url).await
}

#[tauri::command]
async fn ext_install_pkg(
    app: AppHandle,
    state: TauriState<'_, Arc<AppState>>,
    repo_url: String,
    pkg: store::RepoPackage,
) -> Result<store::StoreSnapshot, String> {
    let dir = store_root(&app)?;
    let (snap, meta) = store::install_package(&state.client, &dir, &repo_url, pkg).await?;
    if let Some(origins) = meta.origins {
        apply_origins_map(&state.origins, origins);
    }
    Ok(snap)
}

#[tauri::command]
async fn ext_install_recommended(
    app: AppHandle,
    state: TauriState<'_, Arc<AppState>>,
    provider_url: Option<String>,
) -> Result<store::StoreSnapshot, String> {
    let dir = store_root(&app)?;
    let (snap, meta) =
        store::install_recommended(&state.client, &dir, provider_url.as_deref()).await?;
    if let Some(origins) = meta.origins {
        apply_origins_map(&state.origins, origins);
    }
    Ok(snap)
}

#[tauri::command]
async fn ext_uninstall_pkg(app: AppHandle, pkg_id: String) -> Result<store::StoreSnapshot, String> {
    let dir = store_root(&app)?;
    store::uninstall_package(&dir, &pkg_id).await
}

#[tauri::command]
async fn ext_remove_repo(app: AppHandle, repo_url: String) -> Result<store::StoreSnapshot, String> {
    let dir = store_root(&app)?;
    store::remove_repo(&dir, &repo_url).await
}

#[tauri::command]
fn ext_clear_home_cache(app: AppHandle) -> Result<(), String> {
    let dir = store_root(&app)?;
    store::clear_home_cache(&dir);
    Ok(())
}

#[tauri::command]
fn ext_mark_watched(app: AppHandle, ep_id: String) -> Result<(), String> {
    let dir = store_root(&app)?;
    store::mark_watched(&dir, &ep_id)
}

#[tauri::command]
fn ext_set_source_override(app: AppHandle, item_id: String, source: Option<String>) -> Result<(), String> {
    let dir = store_root(&app)?;
    store::set_source_override(&dir, &item_id, source.as_deref())
}

#[tauri::command]
async fn ext_check_updates(
    app: AppHandle,
    state: TauriState<'_, Arc<AppState>>,
) -> Result<store::UpdateCheckResult, String> {
    let dir = store_root(&app)?;
    let ver = app.package_info().version.to_string();
    Ok(store::check_for_updates(&state.client, &dir, &ver).await)
}

#[tauri::command]
async fn ext_call(
    app: AppHandle,
    state: TauriState<'_, Arc<AppState>>,
    method: String,
    args_json: String,
) -> Result<serde_json::Value, String> {
    let dir = store_root(&app)?;
    let (pkg_id, code) = store::active_package_code(&dir)?;
    let (mut result, meta) = js_engine::invoke_extension(&pkg_id, &code, &method, &args_json).await?;
    if let Some(origins) = meta.origins {
        apply_origins_map(&state.origins, origins);
    }
    if method == "getHome" {
        store::write_home_cache(&dir, &result);
    } else if method == "getVideoSources" {
        annotate_video_streams(&state.proxy_base, &mut result);
    }
    Ok(result)
}

#[tauri::command]
async fn http_fetch(state: TauriState<'_, Arc<AppState>>, req: FetchReq) -> Result<FetchRes, String> {
    let parsed = Url::parse(&req.url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Unsupported URL scheme".into());
    }

    let method = req
        .method
        .as_deref()
        .unwrap_or("GET")
        .parse::<Method>()
        .map_err(|e| e.to_string())?;

    let mut builder = state
        .client
        .request(method, parsed)
        .timeout(Duration::from_millis(req.timeout_ms.unwrap_or(15000)));

    let mut has_ua = false;
    if let Some(hdrs) = &req.headers {
        for (k, v) in hdrs {
            if k.eq_ignore_ascii_case("user-agent") {
                has_ua = true;
            }
            if !k.eq_ignore_ascii_case("host") && !k.eq_ignore_ascii_case("content-length") {
                builder = builder.header(k.as_str(), v.as_str());
            }
        }
    }
    if !has_ua {
        builder = builder.header(header::USER_AGENT, UA);
    }
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let res = builder.send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let ok = res.status().is_success();
    let final_url = res.url().to_string();

    let mut out_hdrs: HashMap<String, String> = HashMap::new();
    let mut set_cookies: Vec<String> = Vec::new();
    for (k, v) in res.headers().iter() {
        let name = k.as_str().to_ascii_lowercase();
        let val = v.to_str().unwrap_or_default().to_string();
        if name == "set-cookie" {
            set_cookies.push(val);
        } else {
            out_hdrs
                .entry(name)
                .and_modify(|cur| {
                    cur.push_str(", ");
                    cur.push_str(&val);
                })
                .or_insert(val);
        }
    }
    if !set_cookies.is_empty() {
        out_hdrs.insert("set-cookie".into(), set_cookies.join(", "));
    }

    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok(FetchRes {
        ok,
        status,
        url: final_url,
        headers: out_hdrs,
        body,
    })
}

#[derive(Deserialize)]
struct ProxyQuery {
    src: Option<String>,
    url: String,
}

fn make_proxy_url(proxy_base: &str, src: &str, target: &str) -> String {
    format!(
        "{}?src={}&url={}",
        proxy_base,
        url::form_urlencoded::byte_serialize(src.as_bytes()).collect::<String>(),
        url::form_urlencoded::byte_serialize(target.as_bytes()).collect::<String>()
    )
}

fn rewrite_m3u8(body: &str, base_url: &Url, proxy_base: &str, src: &str) -> String {
    body.lines()
        .map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                return line.to_string();
            }
            if trimmed.starts_with('#') {
                if let Some(start) = line.find("URI=\"") {
                    let rest = &line[start + 5..];
                    if let Some(end) = rest.find('"') {
                        let raw_uri = &rest[..end];
                        if let Ok(resolved) = base_url.join(raw_uri) {
                            let proxied = make_proxy_url(proxy_base, src, resolved.as_str());
                            return format!("{}URI=\"{}\"{}", &line[..start], proxied, &rest[end + 1..]);
                        }
                    }
                }
                return line.to_string();
            }
            if let Ok(resolved) = base_url.join(trimmed) {
                return make_proxy_url(proxy_base, src, resolved.as_str());
            }
            line.to_string()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

async fn proxy_handler(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ProxyQuery>,
    req_headers: HeaderMap,
) -> Response {
    let target = match Url::parse(&q.url) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u,
        _ => {
            return Response::builder()
                .status(StatusCode::BAD_REQUEST)
                .body(Body::from("Invalid URL"))
                .unwrap();
        }
    };

    let src = q.src.unwrap_or_default();
    let mut builder = state
        .client
        .get(target.clone())
        .header(header::USER_AGENT, UA);

    if let Some(origin) = resolve_origin(&state.origins, &src, &target) {
        builder = builder
            .header(header::REFERER, format!("{}/", origin))
            .header(header::ORIGIN, origin);
    }

    if let Some(range) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        builder = builder.header(header::RANGE, range);
    }

    let res = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            return Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .body(Body::from(format!("Upstream error: {}", e)))
                .unwrap();
        }
    };

    let status = StatusCode::from_u16(res.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let ct = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let is_m3u8 = target.path().to_ascii_lowercase().ends_with(".m3u8")
        || ct.to_ascii_lowercase().contains("mpegurl");

    if is_m3u8 {
        let final_url = res.url().clone();
        let text = res.text().await.unwrap_or_default();
        let rewritten = rewrite_m3u8(&text, &final_url, &state.proxy_base, &src);
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/vnd.apple.mpegurl; charset=utf-8")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(rewritten))
            .unwrap();
    }

    let mut out = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, ct)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-store");

    for hname in [header::CONTENT_RANGE, header::ACCEPT_RANGES, header::CONTENT_LENGTH] {
        if let Some(val) = res.headers().get(&hname) {
            out = out.header(&hname, val.clone());
        }
    }

    let stream = res.bytes_stream();
    out.body(Body::from_stream(stream)).unwrap()
}

#[tauri::command]
fn cancel_download(state: TauriState<'_, Arc<AppState>>, id: String) {
    if let Ok(map) = state.dl_cancel.lock() {
        if let Some(flag) = map.get(&id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

fn sanitize_filename(raw: &str) -> String {
    let mut out: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .collect();
    out = out.trim().trim_matches('.').to_string();
    if out.is_empty() {
        "LustWave_Video.mp4".to_string()
    } else {
        out
    }
}

fn unique_dest_path(dir: &Path, file_name: &str) -> (PathBuf, String) {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return (candidate, file_name.to_string());
    }
    let p = Path::new(file_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("LustWave_Video");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
    for i in 1..1000 {
        let next_name = if ext.is_empty() {
            format!("{} ({})", stem, i)
        } else {
            format!("{} ({}).{}", stem, i, ext)
        };
        let next = dir.join(&next_name);
        if !next.exists() {
            return (next, next_name);
        }
    }
    (candidate, file_name.to_string())
}

fn apply_source_headers(
    mut builder: reqwest::RequestBuilder,
    origins: &Arc<Mutex<HashMap<String, String>>>,
    src: &str,
    target: &Url,
) -> reqwest::RequestBuilder {
    builder = builder.header(header::USER_AGENT, UA);
    if let Some(origin) = resolve_origin(origins, src, target) {
        builder = builder
            .header(header::REFERER, format!("{}/", origin))
            .header(header::ORIGIN, origin);
    }
    builder
}

fn parse_attr_uri(line: &str) -> Option<&str> {
    let start = line.find("URI=\"")? + 5;
    let rest = &line[start..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn parse_iv_bytes(line: &str, seq: u64) -> [u8; 16] {
    if let Some(idx) = line.find("IV=0x").or_else(|| line.find("IV=0X")) {
        let hex: String = line[idx + 5..]
            .chars()
            .take_while(|c| c.is_ascii_hexdigit())
            .collect();
        if hex.len() <= 32 {
            let padded = format!("{:0>32}", hex);
            let mut iv = [0u8; 16];
            if (0..16).all(|i| {
                u8::from_str_radix(&padded[i * 2..i * 2 + 2], 16)
                    .map(|v| iv[i] = v)
                    .is_ok()
            }) {
                return iv;
            }
        }
    }
    let mut iv = [0u8; 16];
    iv[8..16].copy_from_slice(&seq.to_be_bytes());
    iv
}

fn pick_best_variant(master: &str, base: &Url) -> Option<Url> {
    let lines: Vec<&str> = master.lines().map(|l| l.trim()).collect();
    let mut best_bw: u64 = 0;
    let mut best_url: Option<Url> = None;
    for (i, line) in lines.iter().enumerate() {
        if line.starts_with("#EXT-X-STREAM-INF") {
            let bw = line
                .split(',')
                .find_map(|part| part.trim().strip_prefix("BANDWIDTH="))
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(1);
            if let Some(next) = lines.iter().skip(i + 1).find(|l| !l.is_empty() && !l.starts_with('#')) {
                if let Ok(u) = base.join(next) {
                    if best_url.is_none() || bw > best_bw {
                        best_bw = bw;
                        best_url = Some(u);
                    }
                }
            }
        }
    }
    if best_url.is_some() {
        return best_url;
    }
    lines
        .iter()
        .find(|l| !l.is_empty() && !l.starts_with('#'))
        .and_then(|u| base.join(u).ok())
}

#[tauri::command]
async fn download_video(
    app: AppHandle,
    state: TauriState<'_, Arc<AppState>>,
    req: DownloadReq,
) -> Result<DownloadRes, String> {
    let parsed = Url::parse(&req.url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Unsupported URL scheme".into());
    }

    let src = req.source.clone().unwrap_or_else(|| "m1".to_string());
    let is_hls = req.is_hls.unwrap_or_else(|| parsed.path().to_ascii_lowercase().contains(".m3u8"));
    let mut safe_name = sanitize_filename(&req.file_name);
    if is_hls && safe_name.to_ascii_lowercase().ends_with(".mp4") {
        let len = safe_name.len();
        safe_name.replace_range(len - 4..len, ".ts");
    }

    let cancel = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = state.dl_cancel.lock() {
        map.insert(req.id.clone(), cancel.clone());
    }

    let needs_android_save = cfg!(target_os = "android");
    let dest_dir = if needs_android_save {
        app.path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
    } else {
        app.path()
            .download_dir()
            .or_else(|_| app.path().temp_dir())
            .map_err(|e| e.to_string())?
    };
    let _ = std::fs::create_dir_all(&dest_dir);
    let (dest_path, final_name) = unique_dest_path(&dest_dir, &safe_name);

    let emit_prog = |downloaded: u64, total: u64, pct: f64, status: &str, path: Option<String>, error: Option<String>| {
        let _ = app.emit(
            "download-progress",
            DownloadProgress {
                id: req.id.clone(),
                file_name: final_name.clone(),
                downloaded_bytes: downloaded,
                total_bytes: total,
                percent: pct,
                status: status.to_string(),
                path,
                error,
            },
        );
    };

    emit_prog(0, 0, 0.0, "downloading", None, None);

    let origins_ref = state.origins.clone();

    let result: Result<(), String> = async {
        if is_hls {
            let mut playlist_res = apply_source_headers(state.client.get(parsed.clone()), &origins_ref, &src, &parsed)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            let mut playlist_url = playlist_res.url().clone();
            let mut playlist_text = playlist_res.text().await.map_err(|e| e.to_string())?;

            if playlist_text.contains("#EXT-X-STREAM-INF") {
                let variant = pick_best_variant(&playlist_text, &playlist_url)
                    .ok_or_else(|| "No playable HLS variant found".to_string())?;
                playlist_res = apply_source_headers(state.client.get(variant.clone()), &origins_ref, &src, &variant)
                    .send()
                    .await
                    .map_err(|e| e.to_string())?;
                playlist_url = playlist_res.url().clone();
                playlist_text = playlist_res.text().await.map_err(|e| e.to_string())?;
            }

            let mut current_key_url: Option<Url> = None;
            let mut current_key_bytes: Option<[u8; 16]> = None;
            let mut current_iv_line: Option<String> = None;
            let mut init_url: Option<Url> = None;
            let mut segments: Vec<(Url, Option<(Url, [u8; 16])>)> = Vec::new();
            let mut seg_seq: u64 = 0;

            for raw_line in playlist_text.lines() {
                let line = raw_line.trim();
                if line.is_empty() {
                    continue;
                }
                if let Some(seq_str) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
                    seg_seq = seq_str.trim().parse::<u64>().unwrap_or(0);
                } else if line.starts_with("#EXT-X-KEY:") {
                    if line.contains("METHOD=NONE") {
                        current_key_url = None;
                        current_key_bytes = None;
                        current_iv_line = None;
                    } else if let Some(uri) = parse_attr_uri(line) {
                        let k_url = playlist_url.join(uri).map_err(|e| e.to_string())?;
                        current_key_url = Some(k_url);
                        current_key_bytes = None;
                        current_iv_line = Some(line.to_string());
                    }
                } else if line.starts_with("#EXT-X-MAP:") {
                    if let Some(uri) = parse_attr_uri(line) {
                        if let Ok(u) = playlist_url.join(uri) {
                            init_url = Some(u);
                        }
                    }
                } else if !line.starts_with('#') {
                    let seg_url = playlist_url.join(line).map_err(|e| e.to_string())?;
                    if let Some(ref k_url) = current_key_url {
                        if current_key_bytes.is_none() {
                            let k_bytes = apply_source_headers(state.client.get(k_url.clone()), &origins_ref, &src, k_url)
                                .send()
                                .await
                                .map_err(|e| e.to_string())?
                                .bytes()
                                .await
                                .map_err(|e| e.to_string())?;
                            if k_bytes.len() == 16 {
                                let mut arr = [0u8; 16];
                                arr.copy_from_slice(&k_bytes);
                                current_key_bytes = Some(arr);
                            }
                        }
                    }
                    let key_pair = current_key_bytes.map(|k| {
                        let iv = parse_iv_bytes(current_iv_line.as_deref().unwrap_or(""), seg_seq);
                        (playlist_url.clone(), (k, iv))
                    });
                    segments.push((seg_url, key_pair.map(|(_, pair)| (current_key_url.clone().unwrap(), pair.0)).map(|(u, _)| (u, parse_iv_bytes(current_iv_line.as_deref().unwrap_or(""), seg_seq)))));
                    seg_seq += 1;
                }
            }

            if segments.is_empty() {
                return Err("Empty HLS playlist".into());
            }

            let mut key_cache: HashMap<String, [u8; 16]> = HashMap::new();
            let mut file = File::create(&dest_path).map_err(|e| e.to_string())?;

            if let Some(ref init_u) = init_url {
                let bytes = apply_source_headers(state.client.get(init_u.clone()), &origins_ref, &src, init_u)
                    .send()
                    .await
                    .map_err(|e| e.to_string())?
                    .bytes()
                    .await
                    .map_err(|e| e.to_string())?;
                file.write_all(&bytes).map_err(|e| e.to_string())?;
            }

            let total_segs = segments.len() as u64;
            let mut total_downloaded: u64 = 0;

            for (idx, (seg_url, enc_info)) in segments.into_iter().enumerate() {
                if cancel.load(Ordering::Relaxed) {
                    let _ = std::fs::remove_file(&dest_path);
                    return Err("Cancelled".into());
                }
                let mut seg_bytes = apply_source_headers(state.client.get(seg_url.clone()), &origins_ref, &src, &seg_url)
                    .send()
                    .await
                    .map_err(|e| e.to_string())?
                    .bytes()
                    .await
                    .map_err(|e| e.to_string())?
                    .to_vec();

                if let Some((k_url, iv)) = enc_info {
                    let key_str = k_url.as_str().to_string();
                    let key = if let Some(cached) = key_cache.get(&key_str) {
                        *cached
                    } else {
                        let fetched = apply_source_headers(state.client.get(k_url.clone()), &origins_ref, &src, &k_url)
                            .send()
                            .await
                            .map_err(|e| e.to_string())?
                            .bytes()
                            .await
                            .map_err(|e| e.to_string())?;
                        if fetched.len() != 16 {
                            return Err("Invalid AES-128 key length".into());
                        }
                        let mut arr = [0u8; 16];
                        arr.copy_from_slice(&fetched);
                        key_cache.insert(key_str, arr);
                        arr
                    };
                    let dec = Aes128CbcDec::new_from_slices(&key, &iv).map_err(|e| e.to_string())?;
                    let decrypted = dec
                        .decrypt_padded_mut::<Pkcs7>(&mut seg_bytes)
                        .map_err(|_| "Segment decryption failed".to_string())?
                        .to_vec();
                    seg_bytes = decrypted;
                }

                file.write_all(&seg_bytes).map_err(|e| e.to_string())?;
                total_downloaded += seg_bytes.len() as u64;
                let done_segs = (idx + 1) as u64;
                let pct = (done_segs as f64 / total_segs as f64) * 100.0;
                emit_prog(total_downloaded, 0, pct, "downloading", None, None);
            }
            file.flush().map_err(|e| e.to_string())?;
            Ok(())
        } else {
            let res = apply_source_headers(state.client.get(parsed.clone()), &origins_ref, &src, &parsed)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !res.status().is_success() {
                return Err(format!("HTTP {}", res.status().as_u16()));
            }
            let total = res.content_length().unwrap_or(0);
            let mut file = File::create(&dest_path).map_err(|e| e.to_string())?;
            let mut stream = res.bytes_stream();
            let mut downloaded: u64 = 0;
            let mut last_emit = Instant::now();

            while let Some(chunk) = stream.next().await {
                if cancel.load(Ordering::Relaxed) {
                    drop(file);
                    let _ = std::fs::remove_file(&dest_path);
                    return Err("Cancelled".into());
                }
                let bytes = chunk.map_err(|e| e.to_string())?;
                file.write_all(&bytes).map_err(|e| e.to_string())?;
                downloaded += bytes.len() as u64;
                if last_emit.elapsed() >= Duration::from_millis(120) {
                    let pct = if total > 0 {
                        (downloaded as f64 / total as f64) * 100.0
                    } else {
                        0.0
                    };
                    emit_prog(downloaded, total, pct, "downloading", None, None);
                    last_emit = Instant::now();
                }
            }
            file.flush().map_err(|e| e.to_string())?;
            Ok(())
        }
    }
    .await;

    if let Ok(mut map) = state.dl_cancel.lock() {
        map.remove(&req.id);
    }

    match result {
        Ok(()) => {
            let final_len = std::fs::metadata(&dest_path).map(|m| m.len()).unwrap_or(0);
            let mime_type = if final_name.to_ascii_lowercase().ends_with(".ts") {
                "video/mp2t".to_string()
            } else {
                "video/mp4".to_string()
            };
            let path_str = dest_path.to_string_lossy().to_string();
            emit_prog(
                final_len,
                final_len,
                100.0,
                if needs_android_save { "saving" } else { "done" },
                Some(path_str.clone()),
                None,
            );
            Ok(DownloadRes {
                path: path_str,
                file_name: final_name,
                mime_type,
                needs_android_save,
            })
        }
        Err(err) => {
            let st = if err == "Cancelled" { "cancelled" } else { "error" };
            emit_prog(0, 0, 0.0, st, None, Some(err.clone()));
            Err(err)
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind local proxy");
    std_listener.set_nonblocking(true).expect("nonblocking");
    let port = std_listener.local_addr().unwrap().port();
    let proxy_base = format!("http://127.0.0.1:{}/proxy", port);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(12))
        .build()
        .expect("reqwest client");
    js_engine::init_http_client(client.clone());
    let state = Arc::new(AppState {
        client,
        proxy_base,
        dl_cancel: Arc::new(Mutex::new(HashMap::new())),
        origins: Arc::new(Mutex::new(HashMap::new())),
    });
    let server_state = state.clone();

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            http_fetch,
            get_proxy_base,
            set_source_origins,
            download_video,
            cancel_download,
            ext_get_state,
            ext_fetch_registry,
            ext_add_repo,
            ext_install_pkg,
            ext_install_recommended,
            ext_uninstall_pkg,
            ext_remove_repo,
            ext_clear_home_cache,
            ext_mark_watched,
            ext_set_source_override,
            ext_check_updates,
            ext_call
        ])
        .setup(move |_app| {
            tauri::async_runtime::spawn(async move {
                if let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) {
                    let cors = CorsLayer::new()
                        .allow_origin(Any)
                        .allow_methods(Any)
                        .allow_headers(Any);
                    let app = Router::new()
                        .route("/proxy", get(proxy_handler))
                        .with_state(server_state)
                        .layer(cors);
                    let _ = axum::serve(listener, app).await;
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running LustWave");
}
