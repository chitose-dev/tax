// 送金明細まわりの表示用ラベル(日本語)

export const FLAG_LABELS = {
  PERSONS_ZERO: '人数が0',
  BASE_MISMATCH: '入金額と人数×泊数が合わない',
  NIGHTS_VARY: '泊数が行によって異なる(短縮・延泊)',
  OWNER_ONLY: '自社区分の入金がない',
  NO_FULL_TAX: '滞在中で税額全額が空(人数は入金額からの推定)',
  MULTI_FACILITY: '施設が行によって異なる',
}

export function flagLabel(code) {
  return FLAG_LABELS[code] || `不明な理由(${code})`
}

export const STATE_LABELS = {
  counted: '集計対象',
  excluded: '除外',
  recoveryCandidate: '回収候補',
  resolutionOnly: '解決の受取金のみ',
}

export function stateLabel(state) {
  return STATE_LABELS[state] || state || ''
}

export const KIND_LABELS = {
  'Pass Through Tot': '宿泊税の入金',
  '短期滞在税の調整金転嫁': '調整金転嫁',
  '解決の受取金': '解決の受取金',
}

export function kindLabel(kind) {
  return KIND_LABELS[kind] || kind || ''
}

// 3桁区切り(小数は最大2桁。整数なら小数なし)
const NUM = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 })
export function fmtNum(v) {
  if (v === null || v === undefined || v === '') return '-'
  const n = Number(v)
  if (!Number.isFinite(n)) return '-'
  return NUM.format(n)
}

export function fmtYen(v) {
  const s = fmtNum(v)
  return s === '-' ? s : `${s}円`
}

// 'YYYYMM' / 'YYYY-MM' を 'YYYY-MM' に揃える
export function normYm(s) {
  const m = String(s ?? '').match(/^(\d{4})-?(\d{2})$/)
  return m ? `${m[1]}-${m[2]}` : String(s ?? '')
}

export function ymLabel(ym) {
  const m = normYm(ym).match(/^(\d{4})-(\d{2})$/)
  return m ? `${m[1]}年${Number(m[2])}月` : String(ym ?? '')
}

export function fmtDateTime(v) {
  if (!v) return ''
  const d = new Date(v)
  if (isNaN(d.getTime())) return String(v)
  return d.toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

// APIエラーから日本語メッセージを取り出す(detail が文字列・配列・オブジェクトのどれでも)
export function errorMessage(e, fallback = '処理に失敗しました') {
  const d = e?.data?.detail
  if (typeof d === 'string' && d) return d
  if (Array.isArray(d) && d.length) {
    return d.map(x => (typeof x === 'string' ? x : x?.message || x?.msg || '')).filter(Boolean).join(' / ') || fallback
  }
  if (d && typeof d === 'object') {
    const base = d.message || d.msg || ''
    const codes = d.codes || d.needsReviewCodes || d.reviewCodes
    const extra = Array.isArray(codes) && codes.length ? `(確認コード: ${codes.join('、')})` : ''
    return (base + extra) || fallback
  }
  return e?.message || fallback
}
