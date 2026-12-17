use crate::js_engine::{self, ExtensionMeta};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use url::Url;

pub const DEFAULT_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/definatelynagato/LustWave-Sources/main/repo.json";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoPackage {
    pub id: String,
    pub name: String,
    pub subtitle: Option<String>,
    pub description: Option<String>,
    pub version: String,
    pub sources_count: Option<usize>,
    pub entry: String,
}

fn deserialize_priority<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v: Option<serde_json::Value> = Option::deserialize(deserializer)?;
    Ok(match v {
        Some(serde_json::Value::Bool(b)) => b,
        Some(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(0.0) > 0.0,
        Some(serde_json::Value::String(s)) => matches!(s.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes"),
        _ => false,
    })
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryRepoEntry {
    pub id: String,
    pub name: String,
    pub subtitle: Option<String>,
    pub author: Option<String>,
    #[serde(default, deserialize_with = "deserialize_priority")]
    pub priority: bool,
    pub url: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredRepo {
    pub url: String,
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub author: Option<String>,
    pub packages: Vec<RepoPackage>,
    pub installed_ids: Vec<String>,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPkgSummary {
    pub id: String,
    pub repo_url: String,
    pub name: String,
    pub subtitle: Option<String>,
    pub version: String,
    pub sources_count: Option<usize>,
    pub entry: String,
    pub installed_at: u64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPrefs {
    #[serde(default)]
    pub watched: HashMap<String, bool>,
    #[serde(default)]
    pub source_overrides: HashMap<String, String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreSnapshot {
    pub repos: Vec<StoredRepo>,
    pub packages: Vec<InstalledPkgSummary>,
    pub has_installed: bool,
    pub labels: HashMap<String, String>,
    pub cached_home: Option<serde_json::Value>,
    pub watched: HashMap<String, bool>,
    pub source_overrides: HashMap<String, String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_url: Option<String>,
    pub update_available: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkgUpdateInfo {
    pub id: String,
    pub repo_url: String,
    pub name: String,
    pub installed_version: String,
    pub latest_version: String,
    pub pkg: RepoPackage,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub app: AppUpdateInfo,
    pub packages: Vec<PkgUpdateInfo>,
    pub snapshot: StoreSnapshot,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct StoreDb {
    repos: Vec<StoredRepo>,
    packages: Vec<InstalledPkgSummary>,
    labels: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRepoFile {
    id: Option<String>,
    name: Option<String>,
    description: Option<String>,
    author: Option<String>,
    packages: Option<Vec<RepoPackage>>,
    repos: Option<Vec<RegistryRepoEntry>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn safe_id(id: &str) -> String {
    id.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

fn db_path(store_dir: &Path) -> PathBuf {
    store_dir.join("store.json")
}

fn pkg_file_path(store_dir: &Path, id: &str) -> PathBuf {
    store_dir.join("packages").join(format!("{}.mjs", safe_id(id)))
}

fn home_cache_path(store_dir: &Path) -> PathBuf {
    store_dir.join("home_cache.json")
}

fn user_prefs_path(store_dir: &Path) -> PathBuf {
    store_dir.join("user_prefs.json")
}

pub fn read_prefs(store_dir: &Path) -> UserPrefs {
    if let Ok(raw) = fs::read_to_string(user_prefs_path(store_dir)) {
        if let Ok(prefs) = serde_json::from_str::<UserPrefs>(&raw) {
            return prefs;
        }
    }
    UserPrefs::default()
}

fn write_prefs(store_dir: &Path, prefs: &UserPrefs) -> Result<(), String> {
    fs::create_dir_all(store_dir).map_err(|e| e.to_string())?;
    let txt = serde_json::to_string(prefs).map_err(|e| e.to_string())?;
    fs::write(user_prefs_path(store_dir), txt).map_err(|e| e.to_string())
}

pub fn mark_watched(store_dir: &Path, ep_id: &str) -> Result<(), String> {
    let mut prefs = read_prefs(store_dir);
    prefs.watched.insert(ep_id.to_string(), true);
    write_prefs(store_dir, &prefs)
}

pub fn set_source_override(store_dir: &Path, item_id: &str, source: Option<&str>) -> Result<(), String> {
    let mut prefs = read_prefs(store_dir);
    if let Some(src) = source.filter(|s| !s.trim().is_empty()) {
        prefs.source_overrides.insert(item_id.to_string(), src.to_string());
    } else {
        prefs.source_overrides.remove(item_id);
    }
    write_prefs(store_dir, &prefs)
}

fn read_db(store_dir: &Path) -> StoreDb {
    let p = db_path(store_dir);
    if let Ok(raw) = fs::read_to_string(p) {
        if let Ok(db) = serde_json::from_str::<StoreDb>(&raw) {
            return db;
        }
    }
    StoreDb::default()
}

fn write_db(store_dir: &Path, db: &StoreDb) -> Result<(), String> {
    fs::create_dir_all(store_dir).map_err(|e| e.to_string())?;
    let txt = serde_json::to_string_pretty(db).map_err(|e| e.to_string())?;
    fs::write(db_path(store_dir), txt).map_err(|e| e.to_string())
}

pub fn read_home_cache(store_dir: &Path) -> Option<serde_json::Value> {
    let raw = fs::read_to_string(home_cache_path(store_dir)).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn write_home_cache(store_dir: &Path, val: &serde_json::Value) {
    let _ = fs::create_dir_all(store_dir);
    if let Ok(txt) = serde_json::to_string(val) {
        let _ = fs::write(home_cache_path(store_dir), txt);
    }
}

pub fn clear_home_cache(store_dir: &Path) {
    let _ = fs::remove_file(home_cache_path(store_dir));
}

pub fn snapshot(store_dir: &Path) -> StoreSnapshot {
    let db = read_db(store_dir);
    let pkgs: Vec<InstalledPkgSummary> = db
        .packages
        .into_iter()
        .filter(|p| pkg_file_path(store_dir, &p.id).exists())
        .collect();
    let has_installed = !pkgs.is_empty();
    let cached_home = if has_installed {
        read_home_cache(store_dir)
    } else {
        None
    };
    let prefs = read_prefs(store_dir);
    StoreSnapshot {
        repos: db.repos,
        packages: pkgs,
        has_installed,
        labels: db.labels,
        cached_home,
        watched: prefs.watched,
        source_overrides: prefs.source_overrides,
    }
}

pub fn active_package_code(store_dir: &Path) -> Result<(String, String), String> {
    let db = read_db(store_dir);
    let pkg = db
        .packages
        .into_iter()
        .find(|p| pkg_file_path(store_dir, &p.id).exists())
        .ok_or_else(|| "NO_EXTENSION".to_string())?;
    let code = fs::read_to_string(pkg_file_path(store_dir, &pkg.id))
        .map_err(|e| format!("Failed reading extension {}: {}", pkg.id, e))?;
    Ok((pkg.id, code))
}

async fn fetch_text(client: &reqwest::Client, url_str: &str, timeout_secs: u64) -> Result<String, String> {
    let parsed = Url::parse(url_str.trim()).map_err(|e| e.to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Unsupported repo URL scheme".into());
    }
    let res = client
        .get(parsed)
        .timeout(Duration::from_secs(timeout_secs))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {} fetching {}", res.status().as_u16(), url_str));
    }
    let txt = res.text().await.map_err(|e| e.to_string())?;
    Ok(txt.trim_start_matches('\u{feff}').to_string())
}

fn resolve_entry_url(base_url: &str, entry: &str) -> String {
    if let Ok(base) = Url::parse(base_url) {
        if let Ok(joined) = base.join(entry) {
            return joined.to_string();
        }
    }
    entry.to_string()
}

pub async fn fetch_registry_index(
    client: &reqwest::Client,
    registry_url: Option<&str>,
) -> Result<Vec<RegistryRepoEntry>, String> {
    let clean = registry_url.unwrap_or(DEFAULT_REGISTRY_URL).trim();
    let body = fetch_text(client, clean, 15).await?;
    let parsed: RawRepoFile =
        serde_json::from_str(&body).map_err(|e| format!("Invalid repo JSON: {}", e))?;

    if let Some(repos) = parsed.repos {
        let mut out: Vec<RegistryRepoEntry> = repos
            .into_iter()
            .map(|mut r| {
                r.url = resolve_entry_url(clean, &r.url);
                r
            })
            .collect();
        out.sort_by_key(|r| !r.priority);
        return Ok(out);
    }
    if parsed.packages.is_some() {
        return Ok(vec![RegistryRepoEntry {
            id: parsed.id.unwrap_or_else(|| "custom".into()),
            name: parsed.name.unwrap_or_else(|| "Repository".into()),
            subtitle: parsed.description,
            author: parsed.author,
            priority: true,
            url: clean.to_string(),
        }]);
    }
    Err("Invalid registry repo.json (missing repos array)".into())
}

pub async fn add_or_refresh_repo(
    client: &reqwest::Client,
    store_dir: &Path,
    repo_url: &str,
) -> Result<(StoredRepo, StoreSnapshot), String> {
    let clean = repo_url.trim().to_string();
    let body = fetch_text(client, &clean, 15).await?;
    let parsed: RawRepoFile =
        serde_json::from_str(&body).map_err(|e| format!("Invalid repo JSON: {}", e))?;

    if parsed.packages.is_none() {
        if let Some(repos) = parsed.repos {
            let mut last: Option<StoredRepo> = None;
            for entry in repos {
                let target = resolve_entry_url(&clean, &entry.url);
                let (added, _) = Box::pin(add_or_refresh_repo(client, store_dir, &target)).await?;
                last = Some(added);
            }
            let added = last.ok_or_else(|| "Registry contains no repositories".to_string())?;
            return Ok((added, snapshot(store_dir)));
        }
        return Err("Invalid repo.json (missing packages array)".into());
    }

    let pkgs: Vec<RepoPackage> = parsed
        .packages
        .unwrap_or_default()
        .into_iter()
        .map(|mut p| {
            p.entry = resolve_entry_url(&clean, &p.entry);
            p
        })
        .collect();

    let mut db = read_db(store_dir);
    let prev_ids = db
        .repos
        .iter()
        .find(|r| r.url == clean)
        .map(|r| r.installed_ids.clone())
        .unwrap_or_default();

    let next_repo = StoredRepo {
        url: clean.clone(),
        id: parsed.id.unwrap_or_else(|| clean.clone()),
        name: parsed.name.unwrap_or_else(|| "Custom Repo".into()),
        description: parsed.description,
        author: parsed.author,
        packages: pkgs,
        installed_ids: prev_ids,
        updated_at: now_ms(),
    };

    db.repos.retain(|r| r.url != clean);
    db.repos.insert(0, next_repo.clone());
    write_db(store_dir, &db)?;
    Ok((next_repo, snapshot(store_dir)))
}

pub async fn install_package(
    client: &reqwest::Client,
    store_dir: &Path,
    repo_url: &str,
    pkg: RepoPackage,
) -> Result<(StoreSnapshot, ExtensionMeta), String> {
    let entry_url = resolve_entry_url(repo_url, &pkg.entry);
    let code = fetch_text(client, &entry_url, 25).await?;
    if code.len() < 40 {
        return Err("Downloaded extension bundle is empty".into());
    }

    let meta = js_engine::validate_extension(&code).await?;

    let pkg_dir = store_dir.join("packages");
    fs::create_dir_all(&pkg_dir).map_err(|e| e.to_string())?;
    fs::write(pkg_file_path(store_dir, &pkg.id), &code).map_err(|e| e.to_string())?;

    let mut db = read_db(store_dir);
    for r in db.repos.iter_mut() {
        if r.url == repo_url && !r.installed_ids.contains(&pkg.id) {
            r.installed_ids.push(pkg.id.clone());
            r.updated_at = now_ms();
        }
    }

    let summary = InstalledPkgSummary {
        id: pkg.id.clone(),
        repo_url: repo_url.to_string(),
        name: pkg.name,
        subtitle: pkg.subtitle,
        version: pkg.version,
        sources_count: pkg.sources_count.or(meta.sources_count),
        entry: entry_url,
        installed_at: now_ms(),
    };
    db.packages.retain(|p| p.id != pkg.id);
    db.packages.insert(0, summary);

    if let Some(ref labels) = meta.labels {
        for (k, v) in labels {
            db.labels.insert(k.to_ascii_lowercase(), v.clone());
        }
    }

    write_db(store_dir, &db)?;
    clear_home_cache(store_dir);
    js_engine::reset_runtime().await;

    Ok((snapshot(store_dir), meta))
}

pub async fn install_recommended(
    client: &reqwest::Client,
    store_dir: &Path,
    provider_url: Option<&str>,
) -> Result<(StoreSnapshot, ExtensionMeta), String> {
    let target_url = match provider_url {
        Some(u) if !u.trim().is_empty() => u.trim().to_string(),
        _ => {
            let entries = fetch_registry_index(client, Some(DEFAULT_REGISTRY_URL)).await?;
            let chosen = entries
                .iter()
                .find(|e| e.priority)
                .or_else(|| entries.first())
                .ok_or_else(|| "Registry has no repositories".to_string())?;
            chosen.url.clone()
        }
    };

    let (repo, _) = add_or_refresh_repo(client, store_dir, &target_url).await?;
    let pkg = repo
        .packages
        .into_iter()
        .next()
        .ok_or_else(|| "Provider repo contains no packages".to_string())?;
    install_package(client, store_dir, &repo.url, pkg).await
}

pub async fn uninstall_package(store_dir: &Path, pkg_id: &str) -> Result<StoreSnapshot, String> {
    let _ = fs::remove_file(pkg_file_path(store_dir, pkg_id));
    let mut db = read_db(store_dir);
    db.packages.retain(|p| p.id != pkg_id);
    for r in db.repos.iter_mut() {
        r.installed_ids.retain(|id| id != pkg_id);
    }
    write_db(store_dir, &db)?;
    clear_home_cache(store_dir);
    js_engine::reset_runtime().await;
    Ok(snapshot(store_dir))
}

pub async fn remove_repo(store_dir: &Path, repo_url: &str) -> Result<StoreSnapshot, String> {
    let mut db = read_db(store_dir);
    let mut removed_ids: Vec<String> = Vec::new();
    for r in db.repos.iter().filter(|r| r.url == repo_url) {
        removed_ids.extend(r.installed_ids.iter().cloned());
    }
    for id in &removed_ids {
        let _ = fs::remove_file(pkg_file_path(store_dir, id));
    }
    db.repos.retain(|r| r.url != repo_url);
    db.packages.retain(|p| p.repo_url != repo_url && !removed_ids.contains(&p.id));
    write_db(store_dir, &db)?;
    clear_home_cache(store_dir);
    js_engine::reset_runtime().await;
    Ok(snapshot(store_dir))
}

fn parse_semver_nums(v: &str) -> Vec<u64> {
    v.trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .take(3)
        .map(|s| s.parse::<u64>().unwrap_or(0))
        .collect()
}

pub fn is_newer_version(candidate: &str, current: &str) -> bool {
    let a = parse_semver_nums(candidate);
    let b = parse_semver_nums(current);
    for i in 0..3 {
        let av = *a.get(i).unwrap_or(&0);
        let bv = *b.get(i).unwrap_or(&0);
        if av != bv {
            return av > bv;
        }
    }
    false
}

#[derive(Deserialize)]
struct GhReleaseResp {
    tag_name: Option<String>,
    html_url: Option<String>,
}

pub async fn check_for_updates(
    client: &reqwest::Client,
    store_dir: &Path,
    current_app_version: &str,
) -> UpdateCheckResult {
    let app_fut = async {
        let mut info = AppUpdateInfo {
            current_version: current_app_version.to_string(),
            latest_version: None,
            release_url: None,
            update_available: false,
        };
        if let Ok(res) = client
            .get("https://api.github.com/repos/definatelynagato/LustWave/releases/latest")
            .header(reqwest::header::USER_AGENT, "LustWave-Updater/1.0")
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .timeout(Duration::from_secs(10))
            .send()
            .await
        {
            if res.status().is_success() {
                if let Ok(txt) = res.text().await {
                    if let Ok(parsed) = serde_json::from_str::<GhReleaseResp>(&txt) {
                        if let Some(tag) = parsed.tag_name {
                            let clean = tag.trim().trim_start_matches(['v', 'V']).to_string();
                            info.update_available = is_newer_version(&clean, current_app_version);
                            info.latest_version = Some(clean);
                            info.release_url = parsed.html_url;
                        }
                    }
                }
            }
        }
        info
    };

    let pkgs_fut = async {
        let db = read_db(store_dir);
        let installed_map: HashMap<String, InstalledPkgSummary> = db
            .packages
            .iter()
            .map(|p| (p.id.clone(), p.clone()))
            .collect();
        let mut updates: Vec<PkgUpdateInfo> = Vec::new();
        for repo in db.repos {
            if let Ok((refreshed, _)) = add_or_refresh_repo(client, store_dir, &repo.url).await {
                for pkg in refreshed.packages {
                    if let Some(inst) = installed_map.get(&pkg.id) {
                        if is_newer_version(&pkg.version, &inst.version) {
                            updates.push(PkgUpdateInfo {
                                id: pkg.id.clone(),
                                repo_url: refreshed.url.clone(),
                                name: pkg.name.clone(),
                                installed_version: inst.version.clone(),
                                latest_version: pkg.version.clone(),
                                pkg,
                            });
                        }
                    }
                }
            }
        }
        updates
    };

    let (app, packages) = tokio::join!(app_fut, pkgs_fut);
    UpdateCheckResult {
        app,
        packages,
        snapshot: snapshot(store_dir),
    }
}
