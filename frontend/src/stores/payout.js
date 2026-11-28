import { defineStore } from 'pinia'
import { ref } from 'vue'

// 送金明細まわりの API 呼び出し。計算はしない(表示と操作だけ)。
// 送金明細の行(rows)は、プレビューと取込の間だけ非リアクティブな変数に保持する。
// 中身は readPayoutFile が抜き出した必要列だけで、ゲスト名などは含まない。
function asList(res, ...keys) {
  if (Array.isArray(res)) return res
  for (const k of keys) if (Array.isArray(res?.[k])) return res[k]
  return []
}

export const usePayoutStore = defineStore('payout', () => {
  const imports = ref([])
  const reservations = ref(null) // { asOf, reservations[], totals[] }
  const declarations = ref(null) // { asOf, months[], batches[] }
  const adjustments = ref([])
  const isLoading = ref(false)
  const error = ref('')

  let pendingUpload = null // { clientId, fileName, rows }

  // 読み込みの通し番号。事業者を切り替えた直後に、前の事業者の応答が後から届いても表示を上書きしない
  const seq = { imports: 0, reservations: 0, declarations: 0, adjustments: 0 }

  async function api() {
    return (await import('@/lib/api')).api
  }

  // ---- 取込 ----
  function setPendingUpload(clientId, fileName, rows) {
    pendingUpload = { clientId, fileName, rows }
  }
  function clearPendingUpload() {
    pendingUpload = null
  }

  async function preview() {
    if (!pendingUpload) throw new Error('ファイルが選択されていません')
    const { clientId, fileName, rows } = pendingUpload
    return (await api()).post('/payouts/import/preview', { clientId, fileName, rows })
  }

  async function runImport(replace) {
    if (!pendingUpload) throw new Error('ファイルが選択されていません')
    const { clientId, fileName, rows } = pendingUpload
    const res = await (await api()).post('/payouts/import', { clientId, fileName, rows, replace: !!replace })
    pendingUpload = null
    return res
  }

  async function loadImports(clientId) {
    const mine = ++seq.imports
    const res = await (await api()).get('/payouts/imports', { clientId })
    if (mine !== seq.imports) return imports.value // 古い応答は捨てる
    imports.value = asList(res, 'imports')
    return imports.value
  }

  async function deleteImport(clientId, id) {
    const a = await api()
    await a.delete(`/payouts/imports/${encodeURIComponent(id)}?clientId=${encodeURIComponent(clientId)}`)
  }

  // ---- 予約一覧 ----
  async function loadReservations(clientId) {
    const mine = ++seq.reservations
    const res = await (await api()).get('/payouts/reservations', { clientId })
    if (mine !== seq.reservations) return reservations.value // 古い応答は捨てる
    reservations.value = {
      asOf: res?.asOf ?? null,
      reservations: asList(res, 'reservations'),
      totals: Array.isArray(res?.totals) ? res.totals : [],
    }
    return reservations.value
  }

  async function saveOverride(clientId, code, fields) {
    return (await api()).put(`/payouts/reservations/${encodeURIComponent(code)}/override`, { clientId, ...fields })
  }

  // ---- 手動調整 ----
  async function loadAdjustments(clientId) {
    const mine = ++seq.adjustments
    const res = await (await api()).get('/payouts/adjustments', { clientId })
    if (mine !== seq.adjustments) return adjustments.value // 古い応答は捨てる
    adjustments.value = asList(res, 'adjustments', 'items')
    return adjustments.value
  }
  async function createAdjustment(data) {
    return (await api()).post('/payouts/adjustments', data)
  }
  async function updateAdjustment(id, data) {
    return (await api()).put(`/payouts/adjustments/${encodeURIComponent(id)}`, data)
  }
  async function deleteAdjustment(clientId, id) {
    return (await api()).delete(`/payouts/adjustments/${encodeURIComponent(id)}?clientId=${encodeURIComponent(clientId)}`)
  }

  // ---- 申告確定 ----
  async function loadDeclarations(clientId) {
    const mine = ++seq.declarations
    const res = await (await api()).get('/payouts/declarations', { clientId })
    if (mine !== seq.declarations) return declarations.value // 古い応答は捨てる
    declarations.value = {
      asOf: res?.asOf ?? null,
      months: asList(res, 'months'),
      batches: Array.isArray(res?.batches) ? res.batches : [],
      recoveryCandidateCount: Number(res?.recoveryCandidateCount) || 0,
    }
    return declarations.value
  }
  async function confirmDeclaration(body) {
    return (await api()).post('/payouts/declarations/confirm', body)
  }
  async function cancelDeclaration(clientId, batchId) {
    return (await api()).post('/payouts/declarations/cancel', { clientId, batchId })
  }

  // 読み込んだ内容を消す(事業者の切り替え時)。読み込み中の応答も捨てる
  function clearLoaded() {
    for (const k of Object.keys(seq)) seq[k]++
    imports.value = []
    reservations.value = null
    declarations.value = null
    adjustments.value = []
  }

  // ログアウト時: 取込途中のファイルの行も含めて全部消す
  function reset() {
    clearLoaded()
    pendingUpload = null
  }

  return {
    imports, reservations, declarations, adjustments, isLoading, error,
    setPendingUpload, clearPendingUpload, preview, runImport, loadImports, deleteImport,
    loadReservations, saveOverride,
    loadAdjustments, createAdjustment, updateAdjustment, deleteAdjustment,
    loadDeclarations, confirmDeclaration, cancelDeclaration, clearLoaded, reset,
  }
})
