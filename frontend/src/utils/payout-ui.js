// 送金明細画面の表示まわりの純粋関数(DOM・ストアに依存しない。tests/payout-ui.test.mjs で検証)

function ymParts(ym) {
  const m = String(ym ?? '').match(/^(\d{4})-?(\d{2})$/)
  return m ? { y: Number(m[1]), m: Number(m[2]) } : null
}

// 月の並びを「2026年6月〜8月」の形にする(年をまたぐときは両方に年を付ける)。1か月なら「2026年6月」
export function monthRangeLabel(months) {
  const list = (months || []).map(ymParts).filter(Boolean)
  if (list.length === 0) return ''
  const key = (p) => p.y * 12 + p.m
  const sorted = [...list].sort((a, b) => key(a) - key(b))
  const a = sorted[0]
  const b = sorted[sorted.length - 1]
  if (key(a) === key(b)) return `${a.y}年${a.m}月`
  if (a.y === b.y) return `${a.y}年${a.m}月〜${b.m}月`
  return `${a.y}年${a.m}月〜${b.y}年${b.m}月`
}

// バッチ(確定)の対象月。四半期は items の stayMonth の最小〜最大、無ければ null
export function batchMonths(batch) {
  const set = new Set((batch?.items || []).map(i => i.stayMonth).filter(Boolean))
  if (set.size === 0) return null
  const sorted = [...set].sort()
  return [sorted[0], sorted[sorted.length - 1]]
}

// 確定の単位と期間の表示(履歴・確定済みの最新分)。生のキー(2026-Q3)は出さない
export function batchPeriodLabel(batch, fallbackMonths = null) {
  if (!batch) return ''
  if (batch.periodType === 'quarterly') {
    const range = batchMonths(batch) || fallbackMonths
    return `3か月 ${range ? monthRangeLabel(range) : batch.periodKey}`
  }
  return `1か月 ${monthRangeLabel([batch.periodKey])}`
}

// 画面に表示する 施設×月 の行を作る。サーバーの months に無い組み合わせは 0 人泊で補う
// (確定時にサーバーが 期間の全月 × 対象施設 を照合するため、表示と一致させる)
export function buildPeriodRows({ months, facilityIds, periodMonthsFor }) {
  const byKey = new Map()
  for (const m of months || []) byKey.set(`${m.facilityId}|${String(m.stayMonth).replace(/^(\d{4})-?(\d{2})$/, '$1-$2')}`, m)
  const rows = []
  for (const fid of facilityIds) {
    for (const ym of periodMonthsFor(fid)) {
      const found = byKey.get(`${fid}|${ym}`)
      rows.push(found
        ? { ...found, ym }
        : { facilityId: fid, stayMonth: ym, ym, current: { personNights: 0, taxAmount: 0 }, confirmed: null, diff: null, needsReviewCount: 0 })
    }
  }
  return rows
}

// 確定リクエストの expected。ダイアログに出した行の配列から作る
export function buildExpected(rows) {
  return (rows || []).map(r => ({
    facilityId: r.facilityId,
    stayMonth: r.ym,
    personNights: Number(r.current?.personNights) || 0,
  }))
}

// 期間の既定の選択: 確定できる最新の期間(最終月が取込済みで、どの月も未確定)。無ければ最新の期間。
// options は新しい順の [{ value, months: ['YYYY-MM', ...] }]
export function pickDefaultPeriod(options, asOfYm, confirmedMonths = new Set()) {
  const list = options || []
  const ok = list.find(o => {
    const ms = o.months || []
    if (ms.length === 0) return false
    const last = [...ms].sort().slice(-1)[0]
    return last <= asOfYm && !ms.some(m => confirmedMonths.has(m))
  })
  return (ok || list[0])?.value || ''
}

// 予約一覧の「解決の受取金」絞り込み: 回収候補・解決の受取金のみ・回収リストに入れた予約
export function isResolutionItem(r) {
  if (!r) return false
  if (r.state === 'recoveryCandidate' || r.state === 'resolutionOnly') return true
  return !!(r.hasResolutionRows && r.override?.inRecovery)
}

// 状態バッジの文言。回収リストに入れた予約(集計対象のまま)は「回収リスト」
export function stateBadgeLabel(r, baseLabel) {
  if (r?.state === 'counted' && r.hasResolutionRows && r.override?.inRecovery) return '回収リスト'
  return baseLabel
}

// 人数の手入力を取り消すときに送る内容(メモも空にする)
export function clearPersonsFields() {
  return { persons: null, memo: '' }
}

// 取込確認画面: 行番号 0 はファイル全体・設定のエラー。行番号欄は「-」
export function errorLineLabel(lineNo) {
  return Number.isInteger(lineNo) && lineNo > 0 ? String(lineNo) : '-'
}

// 集計画面の合計行の件数: 送金明細由来の行だけなら「-」(各行と同じ)
export function grandRecordsLabel(items) {
  const list = items || []
  const counted = list.filter(i => !i.fromPayout)
  if (list.length > 0 && counted.length === 0) return '-'
  return String(counted.reduce((s, i) => s + (Number(i.totalRecords) || 0), 0))
}

// 期間内で未取込の送金月(BE の確定条件と同じ範囲)。
// 範囲 = min(最初の取込済み月, max(課税開始月, 期間の最初の月)) 〜 期間の最終月
export function missingImportMonths({ importMonths, periodMonths, taxStartYm }) {
  const have = new Set(importMonths || [])
  const pm = [...(periodMonths || [])].sort()
  if (pm.length === 0 || have.size === 0) return []
  const last = pm[pm.length - 1]
  const firstNeeded = pm[0] > taxStartYm ? pm[0] : taxStartYm
  const firstHave = [...have].sort()[0]
  const start = firstHave < firstNeeded ? firstHave : firstNeeded
  const out = []
  let [y, m] = start.split('-').map(Number)
  while (`${y}-${String(m).padStart(2, '0')}` <= last && out.length < 120) {
    const ym = `${y}-${String(m).padStart(2, '0')}`
    if (!have.has(ym)) out.push(ym)
    m++; if (m > 12) { m = 1; y++ }
  }
  return out
}

// 期間の最終月の翌月。月末日にチェックインした予約の入金は翌月の送金明細に載るため、
// 翌月分(月の途中まででよい)が未取込なら、その月を返す(取込済みなら '')。
export function nextMonthToImport({ importMonths, lastMonth }) {
  if (!lastMonth) return ''
  let [y, m] = lastMonth.split('-').map(Number)
  m++; if (m > 12) { m = 1; y++ }
  const next = `${y}-${String(m).padStart(2, '0')}`
  return (importMonths || []).includes(next) ? '' : next
}
