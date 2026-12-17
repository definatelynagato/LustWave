use base64::{engine::general_purpose::STANDARD as B64_STD, Engine as _};
use rquickjs::{
    context::EvalOptions,
    function::Async,
    AsyncContext, AsyncRuntime, CatchResultExt, CaughtError, Ctx, Error as QjsError, Function,
    Func, Promise, Result as QjsResult,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Arc, OnceLock},
    time::Duration,
};
use tokio::sync::Mutex as AsyncMutex;

const DEFAULT_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const POLYFILL_JS: &str = r#"
(function(g) {
  'use strict';
  if (!g.console) {
    g.console = { log: function() {}, warn: function() {}, error: function() {}, info: function() {} };
  }

  // Native Base64 helpers provided by Rust (__lw_btoa / __lw_atob)
  if (typeof g.btoa !== 'function') g.btoa = g.__lw_btoa;
  if (typeof g.atob !== 'function') g.atob = g.__lw_atob;

  // Lightweight ES2022 TextEncoder / TextDecoder (UTF-8)
  if (typeof g.TextEncoder !== 'function') {
    g.TextEncoder = function TextEncoder() {};
    g.TextEncoder.prototype.encode = function(str) {
      var s = String(str == null ? '' : str);
      var out = [];
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c < 0x80) {
          out.push(c);
        } else if (c < 0x800) {
          out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        } else if ((c & 0xfc00) === 0xd800 && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
          var c2 = s.charCodeAt(++i);
          var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else {
          out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      }
      return new Uint8Array(out);
    };
  }

  if (typeof g.TextDecoder !== 'function') {
    g.TextDecoder = function TextDecoder() {};
    g.TextDecoder.prototype.decode = function(arr) {
      if (!arr) return '';
      var bytes = arr instanceof Uint8Array ? arr : new Uint8Array(arr.buffer || arr);
      var out = '';
      for (var i = 0; i < bytes.length; ) {
        var b0 = bytes[i++];
        if (b0 < 0x80) {
          out += String.fromCharCode(b0);
        } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
          var b1 = bytes[i++];
          out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
        } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
          var b1e = bytes[i++], b2e = bytes[i++];
          out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1e & 0x3f) << 6) | (b2e & 0x3f));
        } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
          var b1f = bytes[i++], b2f = bytes[i++], b3f = bytes[i++];
          var cp = (((b0 & 0x07) << 18) | ((b1f & 0x3f) << 12) | ((b2f & 0x3f) << 6) | (b3f & 0x3f)) - 0x10000;
          out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
        } else {
          out += '\ufffd';
        }
      }
      return out;
    };
  }

  // RFC-3986 URL parser sufficient for adapters, origins, and relative paths
  if (typeof g.URL !== 'function') {
    function normalizePath(p) {
      var parts = p.split('/');
      var stack = [];
      for (var i = 0; i < parts.length; i++) {
        var seg = parts[i];
        if (seg === '' || seg === '.') {
          if (i === parts.length - 1 && stack.length > 0 && p.endsWith('/')) stack.push('');
          continue;
        }
        if (seg === '..') { if (stack.length) stack.pop(); }
        else stack.push(seg);
      }
      return '/' + stack.join('/');
    }

    function parseUrlStr(raw, base) {
      var s = String(raw || '').trim();
      var b = base ? (typeof base === 'string' ? parseUrlStr(base) : base) : null;
      var m = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/);
      if (!m && s.startsWith('//') && b) {
        m = (b.protocol + s).match(/^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/);
      }
      if (!m && b) {
        var hashIdx = s.indexOf('#');
        var hash = hashIdx >= 0 ? s.slice(hashIdx) : '';
        var noHash = hashIdx >= 0 ? s.slice(0, hashIdx) : s;
        var qIdx = noHash.indexOf('?');
        var search = qIdx >= 0 ? noHash.slice(qIdx) : '';
        var relPath = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
        var fullPath;
        if (!relPath) {
          fullPath = b.pathname;
          if (!search) search = b.search;
        } else if (relPath.startsWith('/')) {
          fullPath = normalizePath(relPath);
        } else {
          var dir = b.pathname.replace(/[^/]*$/, '');
          fullPath = normalizePath(dir + relPath);
        }
        return {
          protocol: b.protocol,
          host: b.host,
          hostname: b.hostname,
          port: b.port,
          origin: b.origin,
          pathname: fullPath,
          search: search,
          hash: hash,
          href: b.origin + fullPath + search + hash
        };
      }
      if (!m) throw new TypeError('Invalid URL: ' + s);
      var proto = m[1].toLowerCase();
      var host = m[2];
      var hostParts = host.match(/^([^:]+)(?::(\d+))?$/);
      var hostname = hostParts ? hostParts[1] : host;
      var port = hostParts && hostParts[2] ? hostParts[2] : '';
      var pathname = m[3] ? normalizePath(m[3]) : '/';
      var search = m[4] || '';
      var hash = m[5] || '';
      var origin = proto + '//' + host;
      return {
        protocol: proto,
        host: host,
        hostname: hostname,
        port: port,
        origin: origin,
        pathname: pathname,
        search: search,
        hash: hash,
        href: origin + pathname + search + hash
      };
    }

    g.URL = function URL(input, base) {
      var p = parseUrlStr(input, base);
      this.protocol = p.protocol;
      this.host = p.host;
      this.hostname = p.hostname;
      this.port = p.port;
      this.origin = p.origin;
      this.pathname = p.pathname;
      this.search = p.search;
      this.hash = p.hash;
      this.href = p.href;
    };
    g.URL.prototype.toString = function() { return this.href; };
    g.URL.prototype.toJSON = function() { return this.href; };
  }

  if (typeof g.URLSearchParams !== 'function') {
    g.URLSearchParams = function URLSearchParams(init) {
      this._entries = [];
      if (!init) return;
      var s = String(init).replace(/^\?/, '');
      if (!s) return;
      var pairs = s.split('&');
      for (var i = 0; i < pairs.length; i++) {
        if (!pairs[i]) continue;
        var eq = pairs[i].indexOf('=');
        var k = decodeURIComponent((eq >= 0 ? pairs[i].slice(0, eq) : pairs[i]).replace(/\+/g, ' '));
        var v = eq >= 0 ? decodeURIComponent(pairs[i].slice(eq + 1).replace(/\+/g, ' ')) : '';
        this._entries.push([k, v]);
      }
    };
    g.URLSearchParams.prototype.append = function(k, v) { this._entries.push([String(k), String(v)]); };
    g.URLSearchParams.prototype.set = function(k, v) {
      var key = String(k), val = String(v), replaced = false, next = [];
      for (var i = 0; i < this._entries.length; i++) {
        if (this._entries[i][0] === key) {
          if (!replaced) { next.push([key, val]); replaced = true; }
        } else next.push(this._entries[i]);
      }
      if (!replaced) next.push([key, val]);
      this._entries = next;
    };
    g.URLSearchParams.prototype.get = function(k) {
      var key = String(k);
      for (var i = 0; i < this._entries.length; i++) if (this._entries[i][0] === key) return this._entries[i][1];
      return null;
    };
    g.URLSearchParams.prototype.toString = function() {
      return this._entries.map(function(p) {
        return encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1]);
      }).join('&');
    };
  }

  // Native-backed timers & AbortController
  var _timerSeq = 1;
  var _activeTimers = new Set();
  g.setTimeout = function(fn, ms) {
    var id = _timerSeq++;
    _activeTimers.add(id);
    var args = Array.prototype.slice.call(arguments, 2);
    g.__lw_sleep(Math.max(0, Number(ms) || 0)).then(function() {
      if (_activeTimers.has(id)) {
        _activeTimers.delete(id);
        if (typeof fn === 'function') fn.apply(undefined, args);
      }
    });
    return id;
  };
  g.clearTimeout = function(id) {
    _activeTimers.delete(id);
  };

  if (typeof g.AbortController !== 'function') {
    g.AbortSignal = function AbortSignal() {
      this.aborted = false;
      this._listeners = [];
    };
    g.AbortSignal.prototype.addEventListener = function(type, cb) {
      if (type !== 'abort' || typeof cb !== 'function') return;
      if (this.aborted) { cb(); return; }
      this._listeners.push(cb);
    };
    g.AbortSignal.prototype.removeEventListener = function(type, cb) {
      if (type !== 'abort') return;
      this._listeners = this._listeners.filter(function(f) { return f !== cb; });
    };
    g.AbortController = function AbortController() {
      this.signal = new g.AbortSignal();
    };
    g.AbortController.prototype.abort = function() {
      if (this.signal.aborted) return;
      this.signal.aborted = true;
      var cbs = this.signal._listeners.slice();
      this.signal._listeners = [];
      for (var i = 0; i < cbs.length; i++) {
        try { cbs[i](); } catch (_) {}
      }
    };
  }

  // Native reqwest-backed fetch()
  g.fetch = async function(url, init) {
    var opts = init || {};
    var sig = opts.signal;
    if (sig && sig.aborted) throw new Error('Aborted');

    var hdrs = {};
    if (opts.headers) {
      if (typeof opts.headers.forEach === 'function') {
        opts.headers.forEach(function(v, k) { hdrs[k] = String(v); });
      } else if (Array.isArray(opts.headers)) {
        for (var i = 0; i < opts.headers.length; i++) {
          hdrs[opts.headers[i][0]] = String(opts.headers[i][1]);
        }
      } else {
        var ks = Object.keys(opts.headers);
        for (var j = 0; j < ks.length; j++) hdrs[ks[j]] = String(opts.headers[ks[j]]);
      }
    }

    var reqPromise = g.__lw_http(
      String(url),
      String(opts.method || 'GET'),
      JSON.stringify(hdrs),
      typeof opts.body === 'string' ? opts.body : null,
      Number(opts.timeoutMs || 15000)
    );

    var rawJson;
    if (sig && typeof sig.addEventListener === 'function') {
      var abortPromise = new Promise(function(_, reject) {
        sig.addEventListener('abort', function() { reject(new Error('Aborted')); });
      });
      rawJson = await Promise.race([reqPromise, abortPromise]);
    } else {
      rawJson = await reqPromise;
    }

    var res = JSON.parse(rawJson);
    var lowHdrs = res.headers || {};
    return {
      ok: Boolean(res.ok),
      status: Number(res.status || 0),
      url: String(res.url || url),
      headers: {
        get: function(k) { return lowHdrs[String(k || '').toLowerCase()] || null; },
        forEach: function(cb) {
          var keys = Object.keys(lowHdrs);
          for (var i = 0; i < keys.length; i++) cb(lowHdrs[keys[i]], keys[i]);
        }
      },
      text: async function() { return String(res.body || ''); },
      json: async function() { return JSON.parse(String(res.body || 'null')); }
    };
  };
})(globalThis);
"#;

static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

pub fn init_http_client(client: reqwest::Client) {
    let _ = HTTP_CLIENT.set(client);
}

fn get_client() -> reqwest::Client {
    HTTP_CLIENT
        .get()
        .cloned()
        .unwrap_or_else(|| {
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(12))
                .build()
                .expect("reqwest fallback")
        })
}

async fn lw_http(
    url: String,
    method: String,
    headers_json: String,
    body: Option<String>,
    timeout_ms: f64,
) -> QjsResult<String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| QjsError::Unknown)?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(QjsError::Unknown);
    }

    let req_method = method.parse::<reqwest::Method>().unwrap_or(reqwest::Method::GET);
    let mut builder = get_client()
        .request(req_method, parsed)
        .timeout(Duration::from_millis((timeout_ms.max(1000.0)) as u64));

    let hdr_map: HashMap<String, String> = serde_json::from_str(&headers_json).unwrap_or_default();
    let mut has_ua = false;
    for (k, v) in hdr_map {
        if k.eq_ignore_ascii_case("user-agent") {
            has_ua = true;
        }
        if !k.eq_ignore_ascii_case("host") && !k.eq_ignore_ascii_case("content-length") {
            builder = builder.header(k.as_str(), v.as_str());
        }
    }
    if !has_ua {
        builder = builder.header(reqwest::header::USER_AGENT, DEFAULT_UA);
    }
    if let Some(b) = body {
        builder = builder.body(b);
    }

    let res = builder.send().await.map_err(|_| QjsError::Unknown)?;
    let status = res.status().as_u16();
    let ok = res.status().is_success();
    let final_url = res.url().to_string();

    let mut out_hdrs: HashMap<String, String> = HashMap::new();
    for (name, val) in res.headers().iter() {
        let key = name.as_str().to_ascii_lowercase();
        if let Ok(v) = val.to_str() {
            if key == "set-cookie" {
                out_hdrs
                    .entry(key)
                    .and_modify(|e| {
                        e.push_str(", ");
                        e.push_str(v);
                    })
                    .or_insert_with(|| v.to_string());
            } else {
                out_hdrs.insert(key, v.to_string());
            }
        }
    }

    let body_text = res.text().await.map_err(|_| QjsError::Unknown)?;
    let out = serde_json::json!({
        "ok": ok,
        "status": status,
        "url": final_url,
        "headers": out_hdrs,
        "body": body_text,
    });
    Ok(out.to_string())
}

async fn lw_sleep(ms: f64) -> QjsResult<()> {
    let millis = (ms.max(0.0).min(120_000.0)) as u64;
    tokio::time::sleep(Duration::from_millis(millis)).await;
    Ok(())
}

fn lw_btoa(s: String) -> String {
    let bytes: Vec<u8> = s.chars().map(|c| (c as u32 & 0xff) as u8).collect();
    B64_STD.encode(bytes)
}

fn lw_atob(s: String) -> QjsResult<String> {
    let clean: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = B64_STD.decode(clean.as_bytes()).map_err(|_| QjsError::Unknown)?;
    Ok(bytes.into_iter().map(|b| b as char).collect())
}

fn to_classic_factory_body(esm_code: &str) -> String {
    let trimmed = esm_code.trim();
    if let Some(pos) = trimmed.rfind("export{") {
        let tail = &trimmed[pos..];
        if let Some(as_pos) = tail.find(" as default}") {
            let var_name = tail["export{".len()..as_pos].trim();
            let prefix = &trimmed[..pos];
            return format!("{}return {};", prefix, var_name);
        }
    }
    if let Some(pos) = trimmed.rfind("export {") {
        let tail = &trimmed[pos..];
        if let Some(as_pos) = tail.find(" as default }") {
            let var_name = tail["export {".len()..as_pos].trim();
            let prefix = &trimmed[..pos];
            return format!("{}return {};", prefix, var_name);
        }
    }
    if let Some(pos) = trimmed.find("export default ") {
        let mut s = String::with_capacity(trimmed.len());
        s.push_str(&trimmed[..pos]);
        s.push_str("return ");
        s.push_str(&trimmed[pos + "export default ".len()..]);
        return s;
    }
    format!(
        "{}\nif (typeof createExtension === 'function') return createExtension;\nif (typeof __LUSTWAVE_EXTENSION__ === 'function') return __LUSTWAVE_EXTENSION__;\nreturn null;",
        trimmed
    )
}

fn build_bootstrap_script(ext_code: &str) -> String {
    let factory_body = to_classic_factory_body(ext_code);
    format!(
        r#"
(function(g) {{
  var _factory = (function() {{
{factory_body}
  }})();
  if (typeof _factory !== 'function') {{
    throw new Error('Extension did not export a factory function');
  }}
  var _inst = _factory({{ fetchImpl: g.fetch }});
  g.__lw_ext = _inst;
  g.__lw_invoke = async function(method, argsJson) {{
    var fn = _inst && _inst[method];
    if (typeof fn !== 'function') {{
      throw new Error('Unknown extension method: ' + method);
    }}
    var args = argsJson ? JSON.parse(argsJson) : [];
    var out = await fn.apply(_inst, args);
    return JSON.stringify(out === undefined ? null : out);
  }};
}})(globalThis);
"#
    )
}

fn format_caught_error(ctx: &Ctx<'_>, err: CaughtError<'_>) -> String {
    match err {
        CaughtError::Exception(ex) => {
            let msg = ex.message().unwrap_or_default();
            let stack = ex.stack().unwrap_or_default();
            if stack.is_empty() {
                msg
            } else {
                format!("{}\n{}", msg, stack)
            }
        }
        CaughtError::Value(val) => {
            ctx.json_stringify(val)
                .ok()
                .flatten()
                .and_then(|s| s.to_string().ok())
                .unwrap_or_else(|| "JS rejected with non-Error value".to_string())
        }
        CaughtError::Error(e) => e.to_string(),
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionMeta {
    pub id: Option<String>,
    pub name: Option<String>,
    pub version: Option<String>,
    pub sources_count: Option<usize>,
    pub origins: Option<HashMap<String, String>>,
    pub labels: Option<HashMap<String, String>>,
}

struct LoadedEngine {
    pkg_id: String,
    _runtime: AsyncRuntime,
    context: AsyncContext,
    meta: ExtensionMeta,
}

static ACTIVE_ENGINE: OnceLock<AsyncMutex<Option<LoadedEngine>>> = OnceLock::new();

fn engine_slot() -> &'static AsyncMutex<Option<LoadedEngine>> {
    ACTIVE_ENGINE.get_or_init(|| AsyncMutex::new(None))
}

pub async fn reset_runtime() {
    let mut guard = engine_slot().lock().await;
    *guard = None;
}

async fn boot_context(code: &str) -> Result<(AsyncRuntime, AsyncContext, ExtensionMeta), String> {
    let rt = AsyncRuntime::new().map_err(|e| format!("QuickJS runtime error: {}", e))?;
    rt.set_max_stack_size(8 * 1024 * 1024).await;
    let ctx = AsyncContext::full(&rt)
        .await
        .map_err(|e| format!("QuickJS context error: {}", e))?;

    let boot_script = build_bootstrap_script(code);
    let mut meta_out: Result<ExtensionMeta, String> = Err("Metadata not initialized".into());
    let meta_slot = &mut meta_out;

    ctx.async_with(async |ctx| {
        let g = ctx.globals();
        if let Err(e) = (|| -> QjsResult<()> {
            let http_fn = Function::new(ctx.clone(), Async(lw_http))?;
            let sleep_fn = Function::new(ctx.clone(), Async(lw_sleep))?;
            g.set("__lw_http", http_fn)?;
            g.set("__lw_sleep", sleep_fn)?;
            g.set("__lw_btoa", Func::from(lw_btoa))?;
            g.set("__lw_atob", Func::from(lw_atob))?;
            Ok(())
        })() {
            *meta_slot = Err(format!("Host binding failed: {}", e));
            return;
        }

        if let Err(err) = ctx.eval::<(), _>(POLYFILL_JS).catch(&ctx) {
            *meta_slot = Err(format!("Polyfill error: {}", format_caught_error(&ctx, err)));
            return;
        }

        if let Err(err) = ctx.eval::<(), _>(boot_script.as_str()).catch(&ctx) {
            *meta_slot = Err(format!("Extension load error: {}", format_caught_error(&ctx, err)));
            return;
        }

        let promise_res: Result<Promise, CaughtError<'_>> = (|| {
            let invoke_fn: Function = g.get("__lw_invoke").catch(&ctx)?;
            invoke_fn.call(("getMeta", "[]")).catch(&ctx)
        })();

        match promise_res {
            Ok(p) => match p.into_future::<String>().await.catch(&ctx) {
                Ok(json_str) => {
                    *meta_slot = serde_json::from_str::<ExtensionMeta>(&json_str)
                        .map_err(|e| format!("Invalid extension metadata: {}", e));
                }
                Err(err) => {
                    *meta_slot = Err(format!("getMeta failed: {}", format_caught_error(&ctx, err)));
                }
            },
            Err(err) => {
                *meta_slot = Err(format!("getMeta invoke error: {}", format_caught_error(&ctx, err)));
            }
        }
    })
    .await;

    let meta = meta_out?;
    Ok((rt, ctx, meta))
}

pub async fn validate_extension(code: &str) -> Result<ExtensionMeta, String> {
    let (_rt, _ctx, meta) = boot_context(code).await?;
    Ok(meta)
}

pub async fn invoke_extension(
    pkg_id: &str,
    code: &str,
    method: &str,
    args_json: &str,
) -> Result<(serde_json::Value, ExtensionMeta), String> {
    let mut guard = engine_slot().lock().await;
    let needs_boot = match guard.as_ref() {
        Some(loaded) => loaded.pkg_id != pkg_id,
        None => true,
    };

    if needs_boot {
        *guard = None;
        let (rt, ctx, meta) = boot_context(code).await?;
        *guard = Some(LoadedEngine {
            pkg_id: pkg_id.to_string(),
            _runtime: rt,
            context: ctx,
            meta,
        });
    }

    let loaded = guard.as_ref().ok_or_else(|| "Engine missing".to_string())?;
    let meta = loaded.meta.clone();
    let method_owned = method.to_string();
    let args_owned = args_json.to_string();
    let mut out_res: Result<String, String> = Err("Invoke did not run".into());
    let out_slot = &mut out_res;

    loaded
        .context
        .async_with(async |ctx| {
            let g = ctx.globals();
            let promise_res: Result<Promise, CaughtError<'_>> = (|| {
                let invoke_fn: Function = g.get("__lw_invoke").catch(&ctx)?;
                invoke_fn
                    .call((method_owned.as_str(), args_owned.as_str()))
                    .catch(&ctx)
            })();
            match promise_res {
                Ok(p) => match p.into_future::<String>().await.catch(&ctx) {
                    Ok(json_str) => *out_slot = Ok(json_str),
                    Err(err) => {
                        *out_slot = Err(format!(
                            "{} failed: {}",
                            method_owned,
                            format_caught_error(&ctx, err)
                        ));
                    }
                },
                Err(err) => {
                    *out_slot = Err(format!(
                        "{} invoke error: {}",
                        method_owned,
                        format_caught_error(&ctx, err)
                    ));
                }
            }
        })
        .await;

    let raw = out_res?;
    let val: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON from {}: {}", method, e))?;
    Ok((val, meta))
}
