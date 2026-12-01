import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LinderaAnalyzer, processKoreanTokens, resolveDictDir } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = resolveDictDir(path.join(__dirname, '..'));
const hasKoDic = existsSync(path.join(dictDir, 'lindera-ko-dic'));

test('processKoreanTokens：相邻无空格 NNG+XSV 合并并还原 ~하다，有空格时不合并', () => {
  const noSpace = processKoreanTokens('사랑했어요', [
    { surface: '사랑', byteStart: 0, byteEnd: 6, details: ['NNG', '*', 'T', '사랑', '*', '*', '*', '*'] },
    {
      surface: '했어요',
      byteStart: 6,
      byteEnd: 15,
      details: ['XSV+EP+EC', '*', 'F', '했어요', 'Inflect', 'XSV', 'EC', '하/XSV/*+았/EP/*+어요/EC/*']
    }
  ]);
  assert.deepEqual(noSpace, [{ surface: '사랑했어요', base: '사랑하다', pos: 'XSV+EP+EC', lang: 'ko' }]);

  const withSpace = processKoreanTokens('사랑 했어요', [
    { surface: '사랑', byteStart: 0, byteEnd: 6, details: ['NNG', '*', 'T', '사랑', '*', '*', '*', '*'] },
    {
      surface: '했어요',
      byteStart: 7,
      byteEnd: 16,
      details: ['XSV+EP+EC', '*', 'F', '했어요', 'Inflect', 'XSV', 'EC', '하/XSV/*+았/EP/*+어요/EC/*']
    }
  ]);
  assert.deepEqual(withSpace, [
    { surface: '사랑', base: '사랑', pos: 'NNG', lang: 'ko' },
    { surface: '했어요', base: '했어요', pos: 'XSV+EP+EC', lang: 'ko' }
  ]);
});

test('processKoreanTokens：mock token 无 byteOffset 时走原文游标邻接判定与 VV+ETN 名词化还原', () => {
  const merged = processKoreanTokens('전할래', [
    { surface: '전', details: ['NNG', '*', 'T', '전', '*', '*', '*', '*'] },
    { surface: '할래', details: ['XSV+EC', '*', 'F', '할래', 'Inflect', 'XSV', 'EC', '하/XSV/*+ᆯ래/EC/*'] }
  ]);
  assert.deepEqual(merged, [{ surface: '전할래', base: '전하다', pos: 'XSV+EC', lang: 'ko' }]);

  const nominalized = processKoreanTokens('떨림', [
    { surface: '떨림', details: ['VV+ETN', '*', 'T', '떨림', 'Inflect', 'VV', 'ETN', '떨리/VV/*+ᄆ/ETN/*'] }
  ]);
  assert.deepEqual(nominalized, [{ surface: '떨림', base: '떨리다', pos: 'VV+ETN', lang: 'ko' }]);
});

test(
  'Lindera ko：实际歌词谓词原型还原、代词缩略与复合谓词合并',
  { skip: !hasKoDic && 'missing lindera-ko-dic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });

    // 1. 复合谓词合并：오늘은 전할래 → 전할래(base=전하다)
    const line1 = await analyzer.analyze('오늘은 전할래');
    assert.equal(line1.find((t) => t.surface === '전할래')?.base, '전하다');
    assert.ok(line1.every((t) => t.reading === undefined));

    // 2. 活用形与名词词干还原：숨겨왔(숨기다)、만난(만나다)、느껴(느끼다)、질까(지다)
    const line2 = await analyzer.analyze('숨겨왔던 이야기');
    assert.equal(line2.find((t) => t.surface === '숨겨왔')?.base, '숨기다');

    const line3 = await analyzer.analyze('우연히 널 만난 순간');
    assert.equal(line3.find((t) => t.surface === '널')?.base, '너');
    assert.equal(line3.find((t) => t.surface === '만난')?.base, '만나다');

    const line4 = await analyzer.analyze('작은 떨림이 느껴질까');
    assert.equal(line4.find((t) => t.surface === '작')?.base, '작다');
    assert.equal(line4.find((t) => t.surface === '떨림')?.pos, 'NNG');
    assert.equal(line4.find((t) => t.surface === '느껴')?.base, '느끼다');
    assert.equal(line4.find((t) => t.surface === '질까')?.base, '지다');

    // 3. 独立后续词尾不强吞：만났 + 습니다
    const polite = await analyzer.analyze('만났습니다');
    assert.deepEqual(
      polite.map((t) => [t.surface, t.base]),
      [
        ['만났', '만나다'],
        ['습니다', '습니다']
      ]
    );

    // 4. 形容词不规则与规则动词：예뻤어、먹었어요
    const adj = await analyzer.analyze('예뻤어');
    assert.equal(adj.find((t) => t.surface === '예뻤')?.base, '예쁘다');

    const verb = await analyzer.analyze('먹었어요');
    assert.equal(verb.find((t) => t.surface === '먹')?.base, '먹다');
  }
);
