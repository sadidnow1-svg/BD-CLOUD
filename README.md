# Cloud Gaming Platform (GTA V + Minecraft → mobile browser)

```
Phone browser ──HTTPS/WSS──▶ Caddy ▶ Gateway (auth, scheduler, TURN creds, signaling relay)
      ▲                                   │ HTTP :7000 (agent key)   WS :8081
      │  WebRTC (H.264 + Opus, DataChannel input)                     ▼
      └──────────────────────────────  GPU node (Windows + NVIDIA)
                                         ├─ agent.js     launches GTA V / Minecraft (allow-list)
                                         └─ streamer.py  GStreamer webrtcbin + NVENC + SendInput
```

## 1. GPU node (Windows 10/11, NVIDIA GPU)
1. Install latest NVIDIA driver; log in to an interactive desktop (auto-login recommended).
2. Install GStreamer 1.22+ **MSVC complete** + Python bindings (PyGObject). Easiest: MSYS2 UCRT64 →
   `pacman -S mingw-w64-ucrt-x86_64-{python-gobject,gst-python,gst-plugins-base,gst-plugins-good,gst-plugins-bad,gst-plugins-ugly,python-pip}` then `pip install websockets`.
3. Install Node 18+, Steam (GTA V, appid 271590, logged in & "remember me") and the Minecraft Launcher.
   Set games to **borderless/windowed 1920x1080**. Set `MC_LAUNCHER` if the path differs.
4. `cd streamer && python preflight.py` → everything must say OK.
5. Edit `AGENT_KEY` in `start-node.bat`, run it. Firewall: TCP 7000 and 8081 **only from the gateway IP**; allow UDP (WebRTC) from anywhere.

## 2. Gateway server
```
cp .env.example .env   # fill in values
docker compose up -d
```
Open `https://DOMAIN` on your phone, log in, tap a game.

## Troubleshooting
| Symptom | Fix |
|---|---|
| "সব GPU সার্ভার ব্যস্ত" | Add nodes to `NODES` |
| "গেম চালু করা যায়নি" | `curl http://GPU_IP:7000/health -H "x-agent-key: …"` → `streamer:false` means streamer.py not running |
| Black video | Game not borderless/fullscreen-exclusive; capture needs the same desktop session |
| Connects on Wi‑Fi, fails on 4G | TURN not reachable: open UDP 3478 + 49160-49200 |
| Keys ignored in game | Run streamer/agent as Administrator if game is elevated |
| High latency | Use NVENC (not x264 fallback), server near users, lower `BITRATE_KBPS`/`WIDTH`/`HEIGHT` |

## Legal
GTA V / Minecraft are licensed per user. Offering them to the public requires permission from Rockstar/Take-Two and Microsoft.

## নতুন গেম যোগ করা (কোড পরিবর্তন লাগে না)
1. `config/games.json`-এর `games` অ্যারেতে একটি এন্ট্রি যোগ করুন (`id`, `title`, `emoji`/`cover`, `accent`, `tags`, `controls`, `launch`).
   - Steam গেম: `"launch": {"type":"steam","appid":1234,"process":"Game.exe"}`
   - অন্য গেম: `"launch": {"type":"exe","path":"C:\\...\\game.exe","process":"game.exe"}`
2. দরকার হলে `profiles`-এ নতুন টাচ-কন্ট্রোল লেআউট যোগ করুন (বাটনে `key` বা `mouse`)।
3. `node config/validate.mjs` চালিয়ে যাচাই করুন, তারপর **প্রতিটি GPU নোডে** নতুন `games.json` কপি করুন এবং গেমটি ইনস্টল করুন।
Gateway ফাইল পরিবর্তন নিজে থেকেই লোড করে (রিস্টার্ট লাগে না); গেম বন্ধ করতে চাইলে `"enabled": false`।
নতুন লঞ্চার ধরন (Epic, Battle.net) লাগলে `agent/agent.js`-এর `LAUNCHERS`-এ এক লাইন যোগ করুন।
