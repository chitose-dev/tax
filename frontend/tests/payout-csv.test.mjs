// 送金明細の列抜き出しの単体テスト。
// 実行方法: frontend/ で `npm run test:payout`
// 目的: ゲスト名などの個人情報が、送信データに1文字も含まれないことを保証する。
// 入力はすべて架空データ。
import assert from 'node:assert/strict'
import Papa from 'papaparse'
import Encoding from 'encoding-japanese'
import { extractPayoutRows, readPayoutFile, SEND_KEYS, MAX_PAYOUT_ROWS } from '../src/utils/payout-csv.js'

class FileReaderShim {
  readAsArrayBuffer(file) {
    file.arrayBuffer().then(
      (buf) => this.onload({ target: { result: buf } }),
      (err) => this.onerror(err),
    )
  }
}
globalThis.FileReader = FileReaderShim

const HEADERS = ['日付', '入金予定日', '種別', '確認コード', '予約日', '開始日', '終了日', '泊数', 'ゲスト', 'リスティング', '詳細', '参照コード', '通貨', '金額', '支払い済み', 'サービス料', 'スピード送金の手数料', '清掃料金', '総収入', 'Airbnbが納税する自動設定された税金', 'ホスティング収入年度']
const GUEST = '架空ゲスト花子'
const GUEST2 = 'TESTGUEST-ZZZ'
const REF = 'REFCODE-SECRET-123'
const FEE = '98765'

function row(o) {
  const base = {
    '日付': '09/30/2026', '入金予定日': '10/01/2026', '種別': '', '確認コード': '', '予約日': '09/01/2026',
    '開始日': '', '終了日': '', '泊数': '', 'ゲスト': '', 'リスティング': '', '詳細': '', '参照コード': REF,
    '通貨': 'JPY', '金額': '', '支払い済み': '', 'サービス料': FEE, 'スピード送金の手数料': '', '清掃料金': FEE,
    '総収入': FEE, 'Airbnbが納税する自動設定された税金': '', 'ホスティング収入年度': '2026',
  }
  const m = { ...base, ...o }
  return HEADERS.map(h => m[h])
}

const DATA = [
  row({ '種別': 'Payout', '詳細': 'ビ－アンド架空, 1996 (JPY)に送金', '金額': '12000' }),
  row({ '種別': '予約', '確認コード': 'HMAAAAAAAA', 'ゲスト': GUEST, '詳細': 'メモに' + GUEST2 }),
  row({ '種別': 'Pass Through Tot', '確認コード': 'HMAAAAAAAA', '開始日': '09/29/2026', '終了日': '11/15/2026', '泊数': '47', 'ゲスト': GUEST, 'リスティング': 'H【2室】架空棟、H2【202】架空', '詳細': 'ゲスト詳細' + GUEST2, '金額': '1800', 'Airbnbが納税する自動設定された税金': '18,800' }),
  row({ '種別': '短期滞在税の調整金転嫁', '確認コード': 'HMBBBBBBBB', '開始日': '09/26/2026', '終了日': '09/28/2026', '泊数': '2', 'ゲスト': GUEST2, 'リスティング': 'H2【202】架空', '金額': '-680.00' }),
  row({ '種別': '解決の受取金', '確認コード': 'HMCCCCCCCC', '開始日': '09/05/2026', '終了日': '09/11/2026', '泊数': '6', 'ゲスト': GUEST, 'リスティング': 'H2【203】架空', '金額': '360' }),
  row({ '種別': '調整金', '確認コード': 'HMDDDDDDDD', 'ゲスト': GUEST }),
]

// --- 純粋関数 ---
{
  const r = extractPayoutRows(HEADERS, DATA)
  assert.equal(r.ok, true)
  assert.equal(r.rows.length, 4, '予約・調整金の行は落ちる')
  const json = JSON.stringify(r.rows)
  for (const secret of [GUEST, GUEST2, REF, FEE]) {
    assert.ok(!json.includes(secret), `送信データに個人情報/不要列が含まれている: ${secret}`)
  }
  for (const x of r.rows) {
    assert.deepEqual(Object.keys(x).sort(), [...SEND_KEYS].sort(), '送るキーは固定')
  }
  // ファイルの行順のまま、lineNo はデータ行の順番+2
  assert.deepEqual(r.rows.map(x => x.lineNo), [2, 4, 5, 6])
  const payout = r.rows[0]
  assert.equal(payout.kind, 'Payout')
  assert.equal(payout.payee, 'ビ－アンド架空')
  assert.equal(payout.code, '')
  assert.equal(payout.amount, '', 'Payout 行は金額も送らない')
  const ptt = r.rows[1]
  assert.equal(ptt.code, 'HMAAAAAAAA')
  assert.equal(ptt.nights, '47')
  assert.equal(ptt.amount, '1800')
  assert.equal(ptt.autoTax, '18,800', '値は文字列のまま(解釈はBE)')
  assert.equal(ptt.payee, null, '詳細列は Payout 行以外では送らない')
  assert.equal(r.rows[2].amount, '-680.00')
}

// 列の順序が違っていても、列名で拾う
{
  const order = [3, 0, 2, 19, 13, 5, 6, 7, 9, 10, 8]
  const h2 = order.map(i => HEADERS[i])
  const d2 = DATA.map(rw => order.map(i => rw[i]))
  const r = extractPayoutRows(h2, d2)
  assert.equal(r.ok, true)
  assert.equal(r.rows[1].code, 'HMAAAAAAAA')
  assert.ok(!JSON.stringify(r.rows).includes(GUEST))
}

// 必須列が無い → エラー(送らない)
{
  const h3 = HEADERS.filter(h => h !== 'Airbnbが納税する自動設定された税金')
  const d3 = DATA.map(rw => rw.filter((_, i) => i !== 19))
  const r = extractPayoutRows(h3, d3)
  assert.equal(r.ok, false)
  assert.match(r.error, /Airbnbが納税する自動設定された税金/)
  const r2 = extractPayoutRows(['name', 'age'], [['a', '1']])
  assert.equal(r2.ok, false)
}

// 対象行が1つも無い
{
  const r = extractPayoutRows(HEADERS, [row({ '種別': '予約', 'ゲスト': GUEST })])
  assert.equal(r.ok, false)
}

// 10,000行超
{
  const many = Array.from({ length: MAX_PAYOUT_ROWS + 1 }, () => row({ '種別': 'Pass Through Tot', '確認コード': 'X' }))
  const r = extractPayoutRows(HEADERS, many)
  assert.equal(r.ok, false)
}

// --- ファイル(Shift_JIS / UTF-8 BOM / UTF-8)経由 ---
async function viaFile(bytes, name = '架空_送金明細.csv') {
  return readPayoutFile(new File([bytes], name, { type: 'text/csv' }))
}
const csvText = Papa.unparse([HEADERS, ...DATA])
{
  // Shift_JIS(cp932)
  const sjis = Uint8Array.from(Encoding.convert(Encoding.stringToCode(csvText), { to: 'SJIS', from: 'UNICODE' }))
  const r = await viaFile(sjis)
  assert.equal(r.fileName, '架空_送金明細.csv')
  assert.deepEqual(Object.keys(r).sort(), ['fileName', 'rows'], '戻り値は fileName と rows だけ')
  assert.equal(r.rows.length, 4)
  assert.equal(r.rows[1].listing, 'H【2室】架空棟、H2【202】架空')
  assert.ok(!JSON.stringify(r).includes(GUEST))
  assert.ok(!JSON.stringify(r).includes(REF))
}
{
  // UTF-8 BOM
  const bom = new Uint8Array([0xEF, 0xBB, 0xBF, ...new TextEncoder().encode(csvText)])
  const r = await viaFile(bom)
  assert.equal(r.rows.length, 4)
  assert.equal(r.rows[0].payee, 'ビ－アンド架空')
  assert.ok(!JSON.stringify(r).includes(GUEST))
}
{
  // UTF-8 BOMなし
  const r = await viaFile(new TextEncoder().encode(csvText))
  assert.equal(r.rows.length, 4)
}
// 見出しより列が多い行(引用符なしの「1,800」で列がずれた行)は取り込まない
{
  const shiftedRow = row({ '種別': 'Pass Through Tot', '確認コード': 'HMSHIFT001', '開始日': '09/01/2026', '終了日': '09/03/2026', '泊数': '2', 'リスティング': 'H2【202】架空', '金額': '1800' })
  const i = HEADERS.indexOf('金額')
  const broken = [...shiftedRow.slice(0, i), '1', '800', ...shiftedRow.slice(i + 1)] // 「1,800」が2つのセルに割れた形
  const payout = row({ '種別': 'Payout', '詳細': 'ビ－アンド架空, 1996 (JPY)に送金' })
  const r = extractPayoutRows(HEADERS, [payout, broken])
  assert.equal(r.ok, false)
  assert.match(r.error, /列の数が見出しより多い行があります\(3行目\)/)
  // 末尾に空のセルが多いだけの行は、これまでどおり読める
  const padded = extractPayoutRows(HEADERS, [[...payout, '', ''], [...shiftedRow, '']])
  assert.equal(padded.ok, true)
  assert.equal(padded.rows[1].amount, '1800')
  // 取り込まない種別(予約など)の行は、列が多くても対象外
  const other = row({ '種別': '予約', '確認コード': 'HMSHIFT002' })
  assert.equal(extractPayoutRows(HEADERS, [payout, shiftedRow, [...other, 'x']]).ok, true)
}
// CSV以外は拒否
await assert.rejects(() => readPayoutFile(new File(['x'], 'a.xlsx')), /CSV/)

console.log('payout-csv: all tests passed')
