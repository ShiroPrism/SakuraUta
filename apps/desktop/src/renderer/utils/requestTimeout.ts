/**
 * renderer 侧网络请求的超时包装。
 *
 * 只负责「有限时间内给出结果」：超时抛 `RequestTimeoutError`，由调用方决定是否重发一次。
 * **不取消底层 fetch** —— 迟到的响应由调用方的版本 / 世代守卫丢弃；底层 promise 的
 * resolve / reject 都挂了处理函数，不会变成未处理 rejection。
 */
export class RequestTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestTimeoutError';
  }
}

export function withRequestTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RequestTimeoutError(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
