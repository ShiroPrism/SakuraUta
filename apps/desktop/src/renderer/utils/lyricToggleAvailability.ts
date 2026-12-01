/**
 * 歌词 / 分词展示开关的可见性判定（纯函数）。
 *
 * 与 `VideoPlaybackPanel` 的「有译文轨才渲染翻译开关」同原则：
 * 按当前展示数据判断译文 / 罗马音 / 注音是否真实存在，缺席时隐藏对应按钮，
 * 避免纯中文/纯英语歌词出现点了没反应的「罗马音」等空开关（也不改写用户持久化偏好）。
 */

export function hasLyricTranslation(lines: ReadonlyArray<{ translationText?: string | null }>): boolean {
  return lines.some((line) => Boolean(line.translationText?.trim()));
}

export function hasLyricRomaji(lines: ReadonlyArray<{ romajiText?: string | null }>): boolean {
  return lines.some((line) => Boolean(line.romajiText?.trim()));
}

export function hasLyricRubyHtml(lines: ReadonlyArray<{ rubyText?: string | null }>): boolean {
  return lines.some((line) => Boolean(line.rubyText?.includes('<ruby>')));
}

export function hasParagraphTranslation(lines: ReadonlyArray<{ translationText?: string | null }>): boolean {
  return hasLyricTranslation(lines);
}

export function hasParagraphRomaji(
  lines: ReadonlyArray<{ hasTokenRomaji: boolean; romajiText?: string | null }>
): boolean {
  return lines.some((line) => line.hasTokenRomaji || Boolean(line.romajiText?.trim()));
}
