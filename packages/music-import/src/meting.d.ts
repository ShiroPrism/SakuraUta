/**
 * `@meting/core` 无随包类型 → 本包内声明最小子集（唯一引用点见 `providers/meting.ts`）。
 *
 * 已核实的运行时事实（1.6.1）：
 * - 所有方法返回 JSON 字符串，需先 `format(true)` 再 `JSON.parse`；
 * - 失败**不抛异常**，写 `error` / `status`，`raw` 保留原始响应文本；
 * - `site()` 对未知平台静默回落 netease（本包不依赖该行为）。
 */
declare module '@meting/core' {
  export default class Meting {
    constructor(site?: string);
    site(site: string): this;
    cookie(cookie: string): this;
    format(isFormat?: boolean): this;
    search(keyword: string, options?: Record<string, unknown>): Promise<string>;
    playlist(id: string | number): Promise<string>;
    url(id: string | number, br?: number): Promise<string>;
    lyric(id: string | number): Promise<string>;
    /** 封面（格式化输出 `{"url": "..."}`；netease/tencent 为纯 URL 构造，kugou/kuwo/baidu 内部发一次 song 请求）。 */
    pic(id: string | number, size?: number): Promise<string>;
    /** 当前请求头（`site()` 时由 provider 生成；`cookie()` 覆盖其中的 `Cookie` 字段）。 */
    readonly header: Record<string, string>;
    readonly raw: string | null;
    readonly error: string | null;
    readonly status: string | null;
    static getSupportedPlatforms(): string[];
    static isSupported(site: string): boolean;
  }
}
