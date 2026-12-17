/**
 * TTS 错误归一化。
 *
 * 上层（desktop 服务 / CLI / renderer）只认 `kind`，不需要解析各种底层异常：
 *   - `engine_offline`：引擎不可达（连接拒绝、超时、启动超时）——UI 置灰 + 引导启动；
 *   - `engine_error`：引擎在线但返回非 2xx（如 speaker id 非法、模型未加载）；
 *   - `bad_response`：响应体解析失败或结构不符（引擎版本漂移的信号）。
 */

export type TtsErrorKind = 'engine_offline' | 'engine_error' | 'bad_response';

export class TtsError extends Error {
  readonly kind: TtsErrorKind;
  /**
   * 暂时性故障（限流 / 超时 / 网络中断等）为 true，上层可据此做有限重试；
   * 永久性失败（鉴权拒绝、响应损坏等）为 false。默认 false，避免无依据重试。
   */
  readonly retryable: boolean;

  constructor(kind: TtsErrorKind, message: string, options?: { cause?: unknown; retryable?: boolean }) {
    super(message, options);
    this.name = 'TtsError';
    this.kind = kind;
    this.retryable = options?.retryable === true;
  }
}

export function isTtsError(error: unknown): error is TtsError {
  return error instanceof TtsError;
}

export function isRetryableTtsError(error: unknown): error is TtsError {
  return isTtsError(error) && error.retryable;
}
