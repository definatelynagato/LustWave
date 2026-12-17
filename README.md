<p align="center">
  <img src="./banner.png" alt="LustWave Banner" width="880" />
</p>

<h1 align="center">LustWave</h1>

<p align="center">
  <strong>Tired of Ads, Blur, &amp; Low Quality?</strong><br/>
  Introducing <strong>LustWave</strong> — for the culture, to the culture, from the culture.
</p>

<p align="center">
  <a href="https://github.com/definatelynagato/LustWave/releases/latest">Download Latest Release</a>
</p>

---

## Highlights

- **Clean App + External Repos** — LustWave ships with zero built-in sites. Open **Store** (or use the first-run prompt) to install **Unified Repo** or paste any custom `repo.json` link.
- **Sandboxed Extension Runner** — Extensions run inside an isolated Worker with host-bridged HTTP and dynamic proxy origins.
- **Smart Auto-Failover (20s Timeout)** — If a mirror stalls or fails, playback automatically hops to the next working mirror.
- **Direct Offline Downloads** — Saves episodes straight into your OS **Downloads** folder with a movable live circular progress bubble.
- **Auto-Landscape Fullscreen** — Native landscape orientation lock on Android fullscreen.
- **Instant Startup Cache** — Stale-while-revalidate feed caching + `Alt+M` Study Camo hotkey.

## Getting Sources (Registry & Providers)

**LustWave** keeps a clean 3-layer separation:
1. **`LustWave`** — Pure native app + sandboxed Worker runtime + **Store** UI (zero providers bundled).
2. **[`LustWave-Sources`](https://github.com/definatelynagato/LustWave-Sources)** — Pure registry index (`repo.json` listing community repositories).
3. **[`Unified-Provider`](https://github.com/definatelynagato/Unified-Provider)** — 13-mirror provider package indexed inside `LustWave-Sources`.

On first launch, tap **Install Unified Repo** (automatically fetched via the `LustWave-Sources` registry) or open **Store** and paste any registry/provider `repo.json` link.

## Builds

Grab ready-to-run binaries from **[Releases](https://github.com/definatelynagato/LustWave/releases/latest)**:

| Platform | File | Notes |
| --- | --- | --- |
| **Windows (x64)** | `LustWave.exe` | Standalone portable executable (no installer required) |
| **Android (Universal)** | `LustWave.apk` | Single universal APK (`arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`), R8-minified |

## Building from Source

Zero secrets or private endpoints required:

```bash
cd web
npm ci

# Windows portable EXE
npx tauri build --no-bundle

# Android universal R8 APK
npx tauri android build --apk
```

## Player Shortcuts (Desktop)

- `Space` / `K` — Play / Pause
- `Left` / `Right` — Seek -10s / +10s
- `F` — Fullscreen
- `M` — Mute
- `[` / `]` — Previous / Next Episode
- `Alt + M` — Toggle Study Camo

---

Built by `@sudo_solo`
