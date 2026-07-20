import { normalizeDateString } from './csv-parser'

// Airbnb 2026-07-15仕様変更対応: リスティング名称が「棟名＋、＋部屋名」連結になり
// 施設記号（例: X8, T2, VA）が先頭に来ないケースがあるため、名称中から記号を抽出して照合する。
// 記号は部屋名の命名規約「記号+【部屋番号】」（例: X8【303】）に従い直後に【or[が続くもののみ。
// 誤検知防止のため、記号として認める位置は「先頭」または「読点・カンマ（、,）直後」のみ
// （"B&S KUMAMOTO" の "KU"、"JR玉名駅" の "JR"、"、TV付き" の "TV"、
//  旧形式部屋コード "AB101" の "AB" はいずれも対象外）。
// 照合前にNFKC正規化するため、全角英数字・全角カンマ（Ｘ８、，）も同様に扱う。
// 記号で判定できない場合、裸のコード形式（例: A101, AB101, AA）に限り従来の
// 先頭一致にフォールバック。文章形式（棟名など）は未マッチとして警告表示に倒す。
// バックエンド app/core/listing_matcher.py と同一ロジック。変更時は必ず両方を揃えること。

// \s はPython/JavaScriptで対象文字が異なるため使用しない（FE/BE完全一致のため明示文字クラス）
const SYMBOL_PATTERN = /(?:^|[、,])[ \t　]*([A-Z][1-9A-Z])(?=[ \t　]*[【\[])/g
const BARE_CODE_PATTERN = /^[A-Z][A-Z0-9\-_]*$/

// Python strip() / JS trim() のUnicode対象差を避けるための明示trim。
// 両言語のstrip/trim対象の和集合相当（U+001C-001F/U+0085/U+00A0/U+FEFF含む）を両実装で同一に除去し、
// 呼び出し前処理（BEのvalue.strip() / FEのcsv-parserのtrim()）の差もここで吸収する
const TRIM_PATTERN = /^[ \t\r\n\v\f\u001c-\u001f\u0085\u00a0\u3000\ufeff]+|[ \t\r\n\v\f\u001c-\u001f\u0085\u00a0\u3000\ufeff]+$/g

function normalize(text) {
  return text.normalize('NFKC').replace(TRIM_PATTERN, '').toUpperCase()
}

export function extractSymbolCandidates(listingName) {
  if (!listingName) return []
  const upper = normalize(listingName)
  const candidates = []
  for (const m of upper.matchAll(SYMBOL_PATTERN)) {
    candidates.push(m[1])
  }
  return candidates
}

export function resolveFacilityByRoomCode(roomCode, facilities) {
  if (!roomCode || roomCode.trim().length < 1) {
    return { success: false, error: `部屋コードが無効です: "${roomCode}"` }
  }
  const upper = normalize(roomCode)
  // 空prefixのワイルドカード化を防止。正規化後に重複するprefixは施設IDが最小のものを
  // 採用（バックエンドと同一の決定論）。長いprefix優先・同長は辞書順
  const byPrefix = new Map()
  for (const f of facilities) {
    const p = f.roomCodePrefix ? normalize(f.roomCodePrefix) : ''
    if (!p) continue
    const cur = byPrefix.get(p)
    if (!cur || String(f.id) < String(cur.id)) byPrefix.set(p, f)
  }
  const sorted = [...byPrefix.entries()]
    .map(([prefix, facility]) => ({ prefix, facility }))
    .sort((a, b) => (b.prefix.length - a.prefix.length) || (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0))

  // 1) 記号抽出による照合（新形式・記号が文中にあるケース）
  for (const symbol of extractSymbolCandidates(upper)) {
    const matched = sorted.find(e => symbol.startsWith(e.prefix))
    if (matched) return { success: true, facility: matched.facility }
  }

  // 2) 従来の先頭一致フォールバック（旧形式の裸コードのみ。文章形式は未マッチに倒す）
  if (BARE_CODE_PATTERN.test(upper)) {
    const matched = sorted.find(e => upper.startsWith(e.prefix))
    if (matched) return { success: true, facility: matched.facility }
  }

  return { success: false, error: `部屋コード「${roomCode}」に対応する施設が見つかりません` }
}
export function previewFacilityResolution(records, facilities) {
  const processedRecords = []
  const errors = []
  const facilityBreakdown = {}

  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    const rowNum = record.rowNumber || (i + 2)
    const rowErrors = []

    // CSV-17: 日付バリデーション
    if (record.checkInDate) {
      const ci = new Date(normalizeDateString(record.checkInDate))
      if (isNaN(ci.getTime())) {
        rowErrors.push({ row: rowNum, column: 'checkInDate', message: `開始日が不正です: "${record.checkInDate}"`, value: record.checkInDate, severity: 'error' })
      }
    }
    if (record.checkOutDate) {
      const co = new Date(normalizeDateString(record.checkOutDate))
      if (isNaN(co.getTime())) {
        rowErrors.push({ row: rowNum, column: 'checkOutDate', message: `終了日が不正です: "${record.checkOutDate}"`, value: record.checkOutDate, severity: 'error' })
      }
    }

    // EDGE-08/CSV-19: 日付逆転チェック (CO <= CI)
    if (record.checkInDate && record.checkOutDate) {
      const ci = new Date(normalizeDateString(record.checkInDate))
      const co = new Date(normalizeDateString(record.checkOutDate))
      if (!isNaN(ci.getTime()) && !isNaN(co.getTime()) && co <= ci) {
        rowErrors.push({ row: rowNum, column: 'checkOutDate', message: 'チェックアウト日はチェックイン日より後の日付にしてください', value: record.checkOutDate, severity: 'error' })
      }
    }

    // CSV-18: nights不正チェック
    if (record.nights !== undefined && record.nights !== null && record.nights < 0) {
      rowErrors.push({ row: rowNum, column: 'nights', message: `宿泊日数が不正です: ${record.nights}`, value: String(record.nights), severity: 'error' })
    }

    // EDGE-11: 小数nightsエラー (csv-parserから伝搬)
    if (record._nightsError) {
      rowErrors.push({ row: rowNum, column: 'nights', message: record._nightsError, value: String(record.nights), severity: 'error' })
    }

    const result = resolveFacilityByRoomCode(record.roomCode, facilities)
    if (result.success && rowErrors.length === 0) {
      processedRecords.push({ ...record, rowNumber: rowNum, facilityId: result.facility.id, facilityName: result.facility.facilityName, isValid: true })
      if (!facilityBreakdown[result.facility.id]) {
        facilityBreakdown[result.facility.id] = { facilityId: result.facility.id, facilityName: result.facility.facilityName, count: 0 }
      }
      facilityBreakdown[result.facility.id].count++
    } else if (rowErrors.length > 0) {
      // バリデーションエラー（日付不正等）→ invalid
      if (!result.success) {
        rowErrors.push({ row: rowNum, column: 'roomCode', message: result.error, value: record.roomCode, severity: 'warning' })
      }
      processedRecords.push({ ...record, rowNumber: rowNum, facilityId: result.success ? result.facility.id : null, facilityName: result.success ? result.facility.facilityName : null, isValid: false, error: rowErrors.map(e => e.message).join('; ') })
      errors.push(...rowErrors)
    } else if (!result.success) {
      // EDGE-07: 施設マッチ失敗のみ → 警告付きでisValid=true（そのまま保存可能）
      errors.push({ row: rowNum, column: 'roomCode', message: result.error, value: record.roomCode, severity: 'warning' })
      processedRecords.push({ ...record, rowNumber: rowNum, facilityId: null, facilityName: '（未マッチ）', isValid: true, warning: result.error })
    }
  }
  return { records: processedRecords, facilityBreakdown: Object.values(facilityBreakdown), errors }
}
