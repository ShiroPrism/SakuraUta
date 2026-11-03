export { TtsError, isTtsError } from './errors.js';
export type { TtsErrorKind } from './errors.js';
export type {
  EngineState,
  EngineStatus,
  FetchLike,
  Speaker,
  SpeakerStyle,
  SynthesizeRequest,
  TtsEngine,
  Voice
} from './types.js';
export { VoicevoxEngineClient, DEFAULT_ENGINE_BASE_URL } from './voicevox-client.js';
export type { VoicevoxEngineClientOptions } from './voicevox-client.js';
export { TtsCache, DEFAULT_CACHE_DIR, voicevoxCacheKey } from './tts-cache.js';
export type { TtsCacheKey } from './tts-cache.js';
export {
  VoicevoxEngineManager,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_START_TIMEOUT_MS,
  DEFAULT_STOP_TIMEOUT_MS
} from './engine-manager.js';
export type {
  EnginePathResolution,
  EnginePathSource,
  EnsureRunningResult,
  FsProbe,
  SpawnedChild,
  SpawnedEngineInfo,
  SpawnLike,
  VoicevoxEngineManagerOptions
} from './engine-manager.js';
export {
  VvmModelManager,
  compareModels,
  compareCoreVersions,
  pickCoreVersion,
  DEFAULT_GITHUB_API_BASE,
  DEFAULT_STAGING_DIR,
  DEFAULT_VVM_REPO
} from './vvm-model-manager.js';
export type {
  InstalledVvm,
  RestartEngineOptions,
  RestartEngineOutcome,
  VvmDownloadProgress,
  VvmInstallResult,
  VvmManifest,
  VvmManifestSource,
  VvmModelManagerOptions,
  VvmModelState,
  VvmModelStatus,
  VvmProgressPhase,
  VvmReleaseAsset
} from './vvm-model-manager.js';
export { vvmCharactersForFile, vvmStylesForFile } from './vvm-character-map.js';
export { VVM_CHARACTER_MAP, VVM_CHARACTER_MAP_SOURCE } from './vvm-character-map.generated.js';
export type { VvmCharacterStyleEntry } from './vvm-character-map.generated.js';
export { VoicevoxTtsEngine } from './voicevox-engine.js';
