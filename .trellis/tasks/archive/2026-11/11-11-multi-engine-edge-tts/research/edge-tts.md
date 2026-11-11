# Research — edge-tts 在线合成事实底稿

## 结论

- 当前网络实测（2026-11，本机）：Edge voices 端点 `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=...` 返回 **HTTP 200，约 2.05s**，可达。
- OpenAI API、Google Cloud TTS、Google 翻译 TTS 直连均 12s 超时；不能作为零配置默认。
- 免安装 + 免 key + 日语可用的现实选项只有 edge-tts；它是实验性非官方端点。

## 协议与库

- edge-tts 使用微软 Edge「朗读」的 WebSocket 端点，发送 SSML 文本帧、接收二进制音频帧。
- 需要 Edge UA 与 `Sec-MS-GEC` 令牌；本机时钟偏差、出口 IP、协议变化都可能导致 403。部分实现内置按服务器 Date 校正并重试。
- Node 侧维护中的库：
  - `msedge-tts` 2.1.1（MIT，纯 JS；依赖 ws/axios/buffer/isomorphic-ws/stream-browserify）。
  - `node-edge-tts` 1.2.12（MIT；依赖 ws/yargs/https-proxy-agent）。
- Python `edge-tts` 是 GPL-3.0；Node 库 MIT，可随应用分发。实现前以 npm 页面/仓库的实际许可证为准。
- 输出格式可选 `audio-24khz-48kbitrate-mono-mp3`；renderer `<audio>` 可直接播放 blob MP3，不需要 ffmpeg 转码。
- Electron 主进程 Node 网络栈不走 Chromium/系统代理；v1 不做代理配置。当前网络直连可达。

## 日语声音

- 需以 `/voices/list` 实际返回为准；2026-11-11 本机实测 `ja-JP` 只有两个：Keita、Nanami（顺序 Keita 在前）。
- 默认取返回列表第一个（当前 Keita）；不写死任何 shortName，以运行时列表为准。
- 早期调研记录的 Aoi/Daichi/Mayu/Naoki/Shiori 未在该端点返回，可能是 Azure 全量声线或已下线；不要据此写死。

## 语速

- edge SSML `rate` 是百分比字符串：`+50%` 约 1.5 倍，`-50%` 约 0.5 倍。
- 应用语速 0.5–2.0 → `rate = Math.round((speed - 1) * 100)%`，钳位到 `-50%..+100%`。

## 错误与风险

- 403：时钟偏差/IP 封禁/UA 变化。文案要提示「实验性在线端点，检查网络或稍后重试」。
- 网络不可达：`TtsError('engine_offline')`。
- 端点变更/返回非音频：`TtsError('bad_response')`。
- 不静默回退到 VOICEVOX：声音不同会破坏「听到的音 = 选择的音」。
- 无 SLA；产品上标注实验性，失败可操作。

## 依赖与打包待核实

- `msedge-tts` 的实际 API（voices 拉取、setMetadata、音频流读取、输出格式）要在实现前读库源码/类型确认。
- 是否能在 electron-vite main 构建中正常打包/外部化；安装包体积增量。
- 若不可用，改 `node-edge-tts`；不在本期保留两套实现。

## 来源

- MsEdgeTTS: https://github.com/Migushthe2nd/MsEdgeTTS
- edge-tts (Python): https://github.com/rany2/edge-tts
- LunaTranslator edge 实现: https://github.com/HIllya51/LunaTranslator/blob/main/src/LunaTranslator/tts/edgetts.py
- 本机网络实测：2026-11-11，voices 端点 200 / 2.05s；OpenAI/Google 直连超时。

## 最终实现（2026-11-11）

- `msedge-tts` 在 Electron 主进程（Chromium 初始化后）音频流解析返回空音频；同一适配器在 `ELECTRON_RUN_AS_NODE` 下正常。判断为库对主进程 WebSocket 分帧的兼容问题。
- 切换为 `node-edge-tts`（MIT，直接用 `ws`）的 `streamAudio`；声线列表直接请求 voices 端点（Edge UA + 公开 client token），不再依赖 `msedge-tts`。
- `node-edge-tts` 的 `rate` 接受字符串（`default` / `+50%` / `-50%`）；输出 MP3；`streamAudio` 需同时接受 Node `Buffer` 与 `Uint8Array` 分片。
- 端点会返回 429（请求过于频繁）；应用映射为可操作错误「请稍后重试」，不静默回退。
- 最终方案（ADR-0059）：合成在 `worker_thread` 内执行，主进程只做声线 HTTP 与 worker 请求/响应；`node-edge-tts` 用 pnpm patch 增加 IPv6 优先 lookup，worker 入口先设 DNS 顺序；`package-win.mjs` 对 deploy 平铺副本应用同一补丁。
- Electron main 的 `worker_thread` 夹具实测 11232 字节 MP3；主进程直连的旧实现已被移除。
- 端点 429 是外部限流，应用返回「请求过于频繁，请稍后重试」；不静默回退。
