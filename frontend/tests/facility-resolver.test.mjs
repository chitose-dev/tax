// facility-resolver の単体テスト。
// 実行方法: frontend/ で `npm run test:resolver`
// バックエンド tax-backend/tests/test_listing_matcher.py と同一ケースを
// 維持すること（FE/BEパリティをテストレベルで担保する）。
import { resolveFacilityByRoomCode, extractSymbolCandidates } from '../src/utils/facility-resolver.js'

const FACILITIES = 'ACDEFHJLMNPQRSTVXYK'.split('')
  .map(c => ({ id: `fac-${c}`, facilityName: `施設${c}`, roomCodePrefix: c }))

const resolve = (name, facilities = FACILITIES) => {
  const r = resolveFacilityByRoomCode(name, facilities)
  return r.success ? r.facility.id : null
}

const CASES = [
  // 新形式: 棟名＋、＋記号+【部屋番号】
  ['B&S Kumamoto Hakuzan 南熊本駅近く、X8【303】セミダブルベッド&折り畳みベ.', 'fac-X'],
  ['B&sさんのアパートメント 日赤・県立大近く, 無料駐車場付, キッチン付、T2【302】セミ', 'fac-T'],
  ['B&S Kumamoto Hakuzan 南熊本駅近く、XB【307】セミダブルベッド', 'fac-X'],
  ['B&S KUMAMOTO KAMITORI、VA【601】', 'fac-V'],
  // 従来形式: 記号が先頭
  ['M1【8室】JR玉名駅近く1Kアパート無料駐車場付、【103】セミダブルベッド1台', 'fac-M'],
  ['J1【8室] 無料駐車場付上熊本駅・熊本城・崇城大学近く、【205】', 'fac-J'],
  ['L1【3室】熊本県庁近く無料駐車場付、L3【103】セミダブル', 'fac-L'],
  ['V3【306】上通アーケード、繁華街、熊本城近く。', 'fac-V'],
  // 表記ゆれ
  ['x8【303】小文字', 'fac-X'],
  ['棟名テスト、 X8【303】読点後スペース', 'fac-X'],
  ['棟名テスト、　X8【303】全角スペース', 'fac-X'],
  ['棟名テスト、X8[303]半角括弧', 'fac-X'],
  ['Ｘ８【３０３】全角英数字', 'fac-X'],
  ['棟名テスト，Ｘ８【３０３】全角カンマ', 'fac-X'],
  // 誤検知防止（KUMAMOTOのKU/JR/TSMC/TV等を記号扱いしない）
  ['B&S KUMAMOTO HAKUZAN 南熊本駅近く', null],           // 50字切りでコード欠落
  ['B&S Kumamoto Hakuzan 南熊本駅近く、X', null],         // コードが切れた
  ['B&S Kumamoto Hakuzan 南熊本駅近く、X8', null],        // 【まで切れた
  ['棟名テスト、TV付きの部屋', null],
  ['JR玉名駅近くの8室アパート無料駐車場付、ベッド2台付き', null],  // 文章形式はfallback不可
  ['光の森、TSMC近くの長期滞在向ホテル 無料駐車場付、ワンルーム 201', null],
  ['X10【101】0は記号外', null],
  // 旧形式の裸コード（先頭一致フォールバック互換）
  ['AB101', 'fac-A'],
  ['A201', 'fac-A'],
  ['AA', 'fac-A'],
  // 未マッチ
  ['', null],
  ['無関係な棟名だけ', null],
]

const EXTRACT_CASES = [
  ['B&S KUMAMOTO GINZA S.T、A2【201】', ['A2']],
  ['L1【3室】xx、L3【103】', ['L1', 'L3']],
  ['AB101', []],
]

const fails = []
for (const [listing, expected] of CASES) {
  const actual = resolve(listing)
  if (actual !== expected) fails.push(`[${listing}] expected=${expected} actual=${actual}`)
}
for (const [listing, expected] of EXTRACT_CASES) {
  const actual = extractSymbolCandidates(listing)
  if (JSON.stringify(actual) !== JSON.stringify(expected)) fails.push(`extract [${listing}] expected=${expected} actual=${actual}`)
}

// 空prefixのワイルドカード化防止
const junk = [
  { id: 'fac-junk', facilityName: 'junk', roomCodePrefix: ' ' },
  { id: 'fac-X', facilityName: '施設X', roomCodePrefix: 'X' },
]
if (resolve('無関係な棟名', junk) !== null) fails.push('empty prefix wildcard guard')
if (resolve('棟名、X8【303】', junk) !== 'fac-X') fails.push('empty prefix guard2')

// 長いprefix優先
const twoChar = [
  { id: 'fac-X', facilityName: '施設X', roomCodePrefix: 'X' },
  { id: 'fac-X8', facilityName: '施設X8', roomCodePrefix: 'X8' },
]
if (resolve('棟名、X8【303】', twoChar) !== 'fac-X8') fails.push('longer prefix wins')
if (resolve('棟名、X5【206】', twoChar) !== 'fac-X') fails.push('longer prefix fallback to 1char')

// NFKC同値の重複prefix（A/Ａ）は施設IDが最小のものが必ず勝つ（配列順に依存しない）
const dup1 = [
  { id: 'fac-1', facilityName: '施設1', roomCodePrefix: 'A' },
  { id: 'fac-2', facilityName: '施設2', roomCodePrefix: 'Ａ' },
]
const dup2 = [...dup1].reverse()
if (resolve('A101', dup1) !== 'fac-1') fails.push('duplicate prefix deterministic (order1)')
if (resolve('A101', dup2) !== 'fac-1') fails.push('duplicate prefix deterministic (order2)')

// Unicode trim一貫性: 両言語のstrip/trim対象の和集合を同一にtrim（BEと同一）
if (resolve(' X8【303】 ') !== 'fac-X') fails.push('normal space trim')
if (resolve('　X8【303】') !== 'fac-X') fails.push('fullwidth space trim')
if (resolve('\u0085' + 'X8【303】') !== 'fac-X') fails.push('U+0085 trim (parity with BE)')
if (resolve('\u00a0' + 'X8【303】') !== 'fac-X') fails.push('U+00A0 trim (parity with BE)')
if (resolve('\ufeff' + 'X8【303】') !== 'fac-X') fails.push('U+FEFF trim (parity with BE)')
if (resolve('\u001c' + 'X8【303】') !== 'fac-X') fails.push('U+001C trim (parity with BE)')

// 同一の生prefixが複数施設にある場合も配列順に依存せず施設ID最小が勝つ
const rawDup1 = [
  { id: 'fac-2', facilityName: '施設2', roomCodePrefix: 'A' },
  { id: 'fac-1', facilityName: '施設1', roomCodePrefix: 'A' },
]
const rawDup2 = [...rawDup1].reverse()
if (resolve('A101', rawDup1) !== 'fac-1') fails.push('raw duplicate prefix deterministic (order1)')
if (resolve('A101', rawDup2) !== 'fac-1') fails.push('raw duplicate prefix deterministic (order2)')

// BMP外文字を含む施設IDでもBE(UTF-16BEバイト列順)と同じ勝者を選ぶ
const astralDup = [
  { id: 'fac-\uE000', facilityName: 'PUA', roomCodePrefix: 'A' },
  { id: 'fac-\uD800\uDC00', facilityName: 'astral', roomCodePrefix: 'A' },
]
if (resolve('A101', astralDup) !== 'fac-\uD800\uDC00') fails.push('astral facility id deterministic (order1)')
if (resolve('A101', [...astralDup].reverse()) !== 'fac-\uD800\uDC00') fails.push('astral facility id deterministic (order2)')

if (fails.length) {
  console.error(`===== ${fails.length} FAILURES =====`)
  fails.forEach(f => console.error(f))
  process.exit(1)
}
console.log(`ALL TESTS PASSED (${CASES.length} match cases + ${EXTRACT_CASES.length} extract cases + 4 guards)`)
