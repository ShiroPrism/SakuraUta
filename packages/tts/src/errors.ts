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

  constructor(kind: TtsErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TtsError';
    this.kind = kind;
  }
}

export function isTtsError(error: unknown): error is TtsError {
  return error instanceof TtsError;
}
