// Airbnb 送金明細 CSV から「BE に送ってよい列だけ」を抜き出す。
// 個人情報(ゲスト名など)は、この関数の外に出さない:
//   - 元の全列データはこのモジュールの関数スコープ内でだけ使い、戻り値にも state にも残さない。
//   - 戻り値は { fileName, rows } のみ。rows は下の SEND_KEYS だけを持つ。
// 設計書 docs/PAYOUT_DESIGN.md 1章「FE が送る行」に従う。
import { parseCSV } from './csv-parser'

export const MAX_PAYOUT_ROWS = 10000
export const MAX_PAYOUT_FILE_BYTES = 10 * 1024 * 1024

// 送金明細の列名(ヘッダー)。必須列が1つでも無ければ送金明細ではないファイルとみなす。
export const COLUMN = {
  date: '日付',
  kind: '種別',
  code: '確認コード',
  startDate: '開始日',
  endDate: '終了日',
  nights: '泊数',
  listing: 'リスティング',
  detail: '詳細',
  amount: '金額',
  autoTax: 'Airbnbが納税する自動設定された税金',
}

// BE に送る項目(これ以外は絶対に送らない)
export const SEND_KEYS = [
  'lineNo', 'date', 'kind', 'code', 'startDate', 'endDate',
  'nights', 'listing', 'amount', 'autoTax', 'payee',
]

const KIND_PAYOUT = 'Payout'
const SAVED_KINDS = new Set(['Pass Through Tot', '短期滞在税の調整金転嫁', '解決の受取金'])

function norm(s) {
  return String(s ?? '').normalize('NFKC').replace(/\s+/g, '')
}

function cell(row, idx) {
  const v = row[idx]
  return v == null ? '' : String(v).trim()
}

/**
 * ヘッダー行とデータ行(全列)から、送信用の行配列を作る。純粋関数。
 * @returns {{ ok: true, rows: object[] } | { ok: false, error: string }}
 */
export function extractPayoutRows(headers, dataRows) {
  const normHeaders = (headers || []).map(norm)
  const index = {}
  const missing = []
  for (const [key, name] of Object.entries(COLUMN)) {
    const i = normHeaders.indexOf(norm(name))
    if (i < 0) missing.push(name)
    index[key] = i
  }
  if (missing.length > 0) {
    return {
      ok: false,
      error: `送金明細のファイルではありません(必要な列がありません: ${missing.join('、')})`,
    }
  }

  // 見出しより列が多い行は、金額などに引用符なしのカンマが入って列がずれている(手で作り直したCSV)。
  // ずれたまま読むと金額が別の列の値になるので、取込全体を止める。末尾に空のセルが多いだけの行は対象外
  const headerLen = (headers || []).length
  const shifted = []
  const rows = []
  dataRows.forEach((row, i) => {
    const lineNo = i + 2 // ヘッダーを1行目とした、データ行の順番
    const kind = cell(row, index.kind)
    if ((kind === KIND_PAYOUT || SAVED_KINDS.has(kind)) && row.length > headerLen
        && row.slice(headerLen).some(c => String(c ?? '').trim() !== '')) {
      shifted.push(lineNo)
    }
    if (kind === KIND_PAYOUT) {
      const detail = cell(row, index.detail)
      const comma = detail.indexOf(',')
      const payee = (comma >= 0 ? detail.slice(0, comma) : detail).trim()
      rows.push({
        lineNo, date: cell(row, index.date), kind: KIND_PAYOUT,
        code: '', startDate: '', endDate: '', nights: '', listing: '', amount: '', autoTax: '',
        payee,
      })
    } else if (SAVED_KINDS.has(kind)) {
      rows.push({
        lineNo,
        date: cell(row, index.date),
        kind,
        code: cell(row, index.code),
        startDate: cell(row, index.startDate),
        endDate: cell(row, index.endDate),
        nights: cell(row, index.nights),
        listing: cell(row, index.listing),
        amount: cell(row, index.amount),
        autoTax: cell(row, index.autoTax),
        payee: null,
      })
    }
    // それ以外の種別は送らない
  })

  if (shifted.length > 0) {
    const where = shifted.slice(0, 5).join('、') + (shifted.length > 5 ? ` ほか${shifted.length - 5}行` : '')
    return {
      ok: false,
      error: `列の数が見出しより多い行があります(${where}行目)。金額などに区切りのカンマが入って、列がずれている可能性があります。Airbnbからダウンロードしたままのファイルを選んでください`,
    }
  }
  if (rows.length === 0) {
    return { ok: false, error: '取り込める行がありません(送金・宿泊税に関する行が見つかりません)' }
  }
  if (rows.length > MAX_PAYOUT_ROWS) {
    return { ok: false, error: `行数が多すぎます(上限${MAX_PAYOUT_ROWS.toLocaleString()}行)` }
  }
  return { ok: true, rows }
}

/**
 * ファイルを読み、送信用の行だけを返す。元の全列データはここで捨てる。
 * @returns {Promise<{ fileName: string, rows: object[] }>} 失敗時は Error を throw
 */
export async function readPayoutFile(file) {
  if (!file) throw new Error('ファイルが選択されていません')
  if (!/\.csv$/i.test(file.name)) throw new Error('CSVファイルを選択してください')
  if (file.size > MAX_PAYOUT_FILE_BYTES) throw new Error('ファイルサイズが大きすぎます(上限10MB)')
  const parsed = await parseCSV(file)
  const result = extractPayoutRows(parsed.headers, parsed.rows)
  // parsed(全列)は参照を持ち越さない
  if (!result.ok) throw new Error(result.error)
  return { fileName: file.name, rows: result.rows }
}
