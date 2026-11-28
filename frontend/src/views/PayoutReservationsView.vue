<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useMasterStore } from '@/stores/master'
import { usePayoutStore } from '@/stores/payout'
import { flagLabel, stateLabel, kindLabel, fmtNum, fmtYen, errorMessage } from '@/utils/payout-labels'
import { isResolutionItem, stateBadgeLabel, clearPersonsFields } from '@/utils/payout-ui'

const authStore = useAuthStore()
const masterStore = useMasterStore()
const payoutStore = usePayoutStore()

const selectedClientId = ref(authStore.clientId || '')
const tab = ref('reservations') // 'reservations' | 'adjustments'
const loading = ref(false)
const loadError = ref('')
const notice = ref('')

const filter = ref('all') // all | review | recovery | excluded
const facilityFilter = ref('')

const data = computed(() => payoutStore.reservations)
const list = computed(() => data.value?.reservations || [])

function facilityName(id) {
  return masterStore.facilities.find(f => f.id === id)?.facilityName || id || '-'
}

const facilityOptions = computed(() => {
  const ids = [...new Set(list.value.map(r => r.facilityId).filter(Boolean))]
  return ids.map(id => ({ id, name: facilityName(id) }))
})

const counts = computed(() => ({
  all: list.value.length,
  review: list.value.filter(r => r.needsReview).length,
  recovery: list.value.filter(isResolutionItem).length,
  excluded: list.value.filter(r => r.state === 'excluded').length,
}))

const filtered = computed(() => {
  return list.value.filter(r => {
    if (facilityFilter.value && r.facilityId !== facilityFilter.value) return false
    if (filter.value === 'review') return r.needsReview
    if (filter.value === 'recovery') return isResolutionItem(r)
    if (filter.value === 'excluded') return r.state === 'excluded'
    return true
  })
})

const FILTERS = [
  { key: 'all', label: 'すべて' },
  { key: 'review', label: '要確認' },
  { key: 'recovery', label: '解決の受取金' },
  { key: 'excluded', label: '除外' },
]

async function load() {
  const cid = selectedClientId.value
  if (!cid) { payoutStore.reservations = null; return }
  loading.value = true
  loadError.value = ''
  try {
    await payoutStore.loadReservations(cid)
  } catch (e) {
    // 読み込み中に事業者を切り替えた場合、前の事業者の失敗は表示しない
    if (cid === selectedClientId.value) loadError.value = errorMessage(e, '予約一覧を読み込めませんでした')
  } finally {
    if (cid === selectedClientId.value) loading.value = false
  }
}

// ---- 行の展開と編集 ----
const openCode = ref('')
const editPersons = ref('')
const editMemo = ref('')
const saving = ref(false)
const rowError = ref('')

function toggleRow(r) {
  rowError.value = ''
  if (openCode.value === r.code) { openCode.value = ''; return }
  openCode.value = r.code
  editPersons.value = r.override?.persons ?? ''
  editMemo.value = r.override?.memo ?? ''
}

function effectivePersons(r) {
  return r.persons ?? r.computedPersons
}

async function mutate(r, fields) {
  saving.value = true
  rowError.value = ''
  try {
    await payoutStore.saveOverride(selectedClientId.value, r.code, fields)
    notice.value = `確認コード ${r.code} を更新しました`
    await payoutStore.loadReservations(selectedClientId.value)
    const fresh = list.value.find(x => x.code === r.code)
    if (fresh) {
      editPersons.value = fresh.override?.persons ?? ''
      editMemo.value = fresh.override?.memo ?? ''
    }
  } catch (e) {
    rowError.value = errorMessage(e, '更新に失敗しました')
  } finally {
    saving.value = false
  }
}

function savePersons(r) {
  rowError.value = ''
  const raw = String(editPersons.value).trim()
  if (raw === '' || !/^\d+$/.test(raw) || Number(raw) > 99) {
    rowError.value = '人数は0〜99の整数で入力してください'
    return
  }
  if (!String(editMemo.value).trim()) {
    rowError.value = '人数を手入力するときはメモ(理由)が必要です'
    return
  }
  mutate(r, { persons: Number(raw), memo: String(editMemo.value).trim() })
}
function clearPersons(r) { mutate(r, clearPersonsFields()) }
function toggleRecovery(r) { mutate(r, { inRecovery: !r.override?.inRecovery }) }
function toggleExcluded(r) { mutate(r, { excluded: !r.override?.excluded }) }

// ---- 手動調整 ----
const adjLoading = ref(false)
const adjError = ref('')
const adjForm = ref(null) // null | { id, facilityId, startDate, endDate, persons, memo }
const adjSaving = ref(false)
const adjFormError = ref('')
const adjDeleteTarget = ref(null)

const clientFacilities = computed(() =>
  masterStore.facilities.filter(f => f.clientId === selectedClientId.value && f.isActive !== false)
)

async function loadAdjustments() {
  const cid = selectedClientId.value
  if (!cid) return
  adjLoading.value = true
  adjError.value = ''
  try {
    await payoutStore.loadAdjustments(cid)
  } catch (e) {
    if (cid === selectedClientId.value) adjError.value = errorMessage(e, '手動調整を読み込めませんでした')
  } finally {
    if (cid === selectedClientId.value) adjLoading.value = false
  }
}

function openAdjForm(a = null) {
  adjFormError.value = ''
  adjForm.value = a
    ? { id: a.id, facilityId: a.facilityId, startDate: a.startDate, endDate: a.endDate, persons: a.persons, memo: a.memo || '' }
    : { id: null, facilityId: clientFacilities.value[0]?.id || '', startDate: '', endDate: '', persons: 1, memo: '' }
}

async function saveAdj() {
  const f = adjForm.value
  adjFormError.value = ''
  if (!f.facilityId) { adjFormError.value = '施設を選択してください'; return }
  if (!f.startDate || !f.endDate) { adjFormError.value = '開始日と終了日を入力してください'; return }
  if (f.endDate <= f.startDate) { adjFormError.value = '終了日は開始日より後にしてください'; return }
  const p = Number(f.persons)
  if (!Number.isInteger(p) || p < 1 || p > 999) { adjFormError.value = '人数は1〜999の整数で入力してください'; return }
  adjSaving.value = true
  try {
    const body = { clientId: selectedClientId.value, facilityId: f.facilityId, startDate: f.startDate, endDate: f.endDate, persons: p, memo: String(f.memo || '').trim() }
    if (f.id) await payoutStore.updateAdjustment(f.id, body)
    else await payoutStore.createAdjustment(body)
    adjForm.value = null
    await Promise.all([loadAdjustments(), payoutStore.loadReservations(selectedClientId.value)])
  } catch (e) {
    adjFormError.value = errorMessage(e, '保存に失敗しました')
  } finally {
    adjSaving.value = false
  }
}

async function deleteAdj() {
  const a = adjDeleteTarget.value
  if (!a) return
  adjSaving.value = true
  adjError.value = ''
  try {
    await payoutStore.deleteAdjustment(selectedClientId.value, a.id)
    adjDeleteTarget.value = null
    await Promise.all([loadAdjustments(), payoutStore.loadReservations(selectedClientId.value)])
  } catch (e) {
    adjDeleteTarget.value = null
    adjError.value = errorMessage(e, '削除に失敗しました')
  } finally {
    adjSaving.value = false
  }
}

// 事業者を切り替えたら、前の事業者の表示(表・絞り込み・エラー)を消してから読み込む
watch(selectedClientId, () => {
  openCode.value = ''; notice.value = ''; loadError.value = ''; adjError.value = ''
  filter.value = 'all'; facilityFilter.value = ''
  payoutStore.clearLoaded()
  load(); loadAdjustments()
})
watch(tab, (t) => { if (t === 'adjustments') loadAdjustments() })
onMounted(() => { load(); loadAdjustments() })
</script>

<script>
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
export default { components: { ConfirmDialog } }
</script>

<template>
  <div data-testid="payout-reservations">
    <div class="page-header">
      <h1>予約一覧(送金明細)</h1>
      <p>送金明細から逆算した人数を確認し、必要なものを修正します</p>
    </div>

    <div v-if="authStore.isAdmin" class="card mb-4">
      <div class="card-body">
        <div class="form-group" style="max-width:300px;margin-bottom:0">
          <label>事業者</label>
          <select v-model="selectedClientId" data-testid="payout-res-client-select">
            <option value="">選択してください</option>
            <option v-for="c in masterStore.clients" :key="c.id" :value="c.id">{{ c.clientName }}</option>
          </select>
        </div>
      </div>
    </div>

    <div class="tabs">
      <button type="button" :class="['tab', { active: tab === 'reservations' }]" data-testid="payout-tab-reservations" @click="tab = 'reservations'">予約一覧</button>
      <button type="button" :class="['tab', { active: tab === 'adjustments' }]" data-testid="payout-tab-adjustments" @click="tab = 'adjustments'">手動調整</button>
    </div>

    <div v-if="!selectedClientId" class="card"><div class="card-body empty-state"><p>事業者を選択してください</p></div></div>

    <!-- 予約一覧 -->
    <template v-else-if="tab === 'reservations'">
      <div v-if="loadError" class="alert alert-error" data-testid="payout-res-error">{{ loadError }}</div>
      <div v-if="notice" class="alert alert-success" data-testid="payout-res-notice">{{ notice }}</div>

      <div v-if="loading && !data" class="card"><div class="card-body empty-state" data-testid="payout-res-loading"><p>読み込み中...</p></div></div>

      <template v-else-if="data">
        <div class="card mb-4">
          <div class="card-body">
            <div class="filter-row">
              <div class="text-sm" data-testid="payout-res-asof">
                判定基準日: <strong>{{ data.asOf || '-' }}</strong>
                <span class="text-gray">(1か月分を取り込み済みの最新の送金月の末日)</span>
              </div>
              <div class="filter-buttons">
                <button
                  v-for="f in FILTERS" :key="f.key" type="button"
                  :class="['btn-sm', filter === f.key ? 'btn-primary' : 'btn-secondary']"
                  :data-testid="'payout-filter-' + f.key"
                  @click="filter = f.key"
                >{{ f.label }}({{ counts[f.key] }})</button>
              </div>
              <div class="form-group" style="margin:0;min-width:200px">
                <select v-model="facilityFilter" data-testid="payout-filter-facility" aria-label="施設で絞り込み">
                  <option value="">すべての施設</option>
                  <option v-for="f in facilityOptions" :key="f.id" :value="f.id">{{ f.name }}</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-body" style="padding:0">
            <div v-if="list.length === 0" class="empty-state" data-testid="payout-res-empty">
              <p>予約がありません。送金明細を取り込んでください。</p>
              <router-link to="/import" class="text-sm">取込画面へ</router-link>
            </div>
            <div v-else-if="filtered.length === 0" class="empty-state" data-testid="payout-res-empty-filtered"><p>該当する予約がありません</p></div>
            <div v-else class="table-wrapper">
              <table class="res-table" data-testid="payout-res-table">
                <thead>
                  <tr>
                    <th>確認コード</th><th>施設</th><th>部屋</th><th>期間</th>
                    <th class="num">泊数</th><th class="num">課税泊数</th><th class="num">税額全額</th><th class="num">自社基準額</th>
                    <th>状態</th><th class="num">人数</th><th>要確認の理由</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="r in filtered" :key="r.code">
                    <tr :class="{ 'row-review': r.needsReview }" :data-testid="'payout-res-row-' + r.code">
                      <td class="mono">{{ r.code }}</td>
                      <td class="text-sm fac-cell">{{ facilityName(r.facilityId) }}</td>
                      <td>{{ r.roomCode || '-' }}</td>
                      <td class="text-sm period-cell">{{ r.startDate }} ~ {{ r.endDate }}</td>
                      <td class="num">{{ fmtNum(r.nights) }}</td>
                      <td class="num">{{ fmtNum(r.taxableNights) }}</td>
                      <td class="num">{{ fmtNum(r.fullTax) }}</td>
                      <td class="num">{{ fmtNum(r.baseAmount) }}</td>
                      <td>
                        <span :class="['badge', r.state === 'counted' ? 'badge-success' : (r.state === 'excluded' ? 'badge-draft' : 'badge-processing')]" :data-testid="'payout-res-state-' + r.code">{{ stateBadgeLabel(r, stateLabel(r.state)) }}</span>
                      </td>
                      <td class="num" :data-testid="'payout-res-persons-' + r.code">
                        <template v-if="r.state === 'counted' || r.state === 'excluded'">
                          {{ fmtNum(effectivePersons(r)) }}
                          <span v-if="r.override && r.override.persons != null" class="text-sm text-gray">(手入力)</span>
                        </template>
                        <template v-else>-</template>
                      </td>
                      <td class="text-sm flags-cell" :data-testid="'payout-res-flags-' + r.code">
                        <div v-for="fl in (r.flags || [])" :key="fl">{{ flagLabel(fl) }}</div>
                        <span v-if="(r.flags || []).length > 0 && !r.needsReview" class="text-gray">(確認済み)</span>
                      </td>
                      <td style="text-align:right;white-space:nowrap">
                        <button class="btn-secondary btn-sm" :data-testid="'payout-res-open-' + r.code" @click="toggleRow(r)">{{ openCode === r.code ? '閉じる' : '開く' }}</button>
                      </td>
                    </tr>
                    <tr v-if="openCode === r.code" class="detail-row" :data-testid="'payout-res-detail-' + r.code">
                      <td colspan="12">
                        <div class="detail-grid detail-sticky">
                          <div>
                            <h4 class="sub-h">入金の内訳</h4>
                            <div class="table-wrapper">
                              <table>
                                <thead><tr><th>送金日</th><th>種別</th><th>区分</th><th class="num">泊数</th><th class="num">金額</th></tr></thead>
                                <tbody>
                                  <tr v-for="(row, i) in (r.rows || [])" :key="i">
                                    <td>{{ row.payoutDate }}</td>
                                    <td class="text-sm">{{ kindLabel(row.kind) }}</td>
                                    <td>{{ row.isOwn ? '自社' : '所有者' }}</td>
                                    <td class="num">{{ fmtNum(row.nights) }}</td>
                                    <td class="num">{{ fmtYen(row.amount) }}</td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                            <p class="text-sm text-gray mt-2">自社入金 {{ fmtYen(r.ownAmount) }} / 所有者入金 {{ fmtYen(r.ownerAmount) }} / 計算上の人数 {{ fmtNum(r.computedPersons) }}</p>
                          </div>
                          <div>
                            <h4 class="sub-h">編集</h4>
                            <div v-if="rowError" class="alert alert-error" data-testid="payout-res-row-error">{{ rowError }}</div>
                            <div class="form-group">
                              <label>人数を手入力する(0〜99)</label>
                              <input v-model="editPersons" type="number" min="0" max="99" step="1" class="input-small" :data-testid="'payout-edit-persons-' + r.code" />
                            </div>
                            <div class="form-group">
                              <label>メモ(人数を手入力するときは必須)</label>
                              <input v-model="editMemo" maxlength="200" :data-testid="'payout-edit-memo-' + r.code" />
                            </div>
                            <div class="flex gap-2" style="flex-wrap:wrap">
                              <button class="btn-primary btn-sm" :disabled="saving" :data-testid="'payout-edit-save-' + r.code" @click="savePersons(r)">人数を保存</button>
                              <button v-if="r.override && r.override.persons != null" class="btn-secondary btn-sm" :disabled="saving" :data-testid="'payout-edit-clear-' + r.code" @click="clearPersons(r)">手入力を取り消す</button>
                            </div>
                            <div class="flex gap-2 mt-4" style="flex-wrap:wrap">
                              <button
                                v-if="r.state !== 'excluded' && (r.state === 'recoveryCandidate' || r.state === 'resolutionOnly' || (r.override && r.override.inRecovery) || r.hasResolutionRows)"
                                class="btn-secondary btn-sm" :disabled="saving" :data-testid="'payout-edit-recovery-' + r.code" @click="toggleRecovery(r)"
                              >{{ r.override && r.override.inRecovery ? '回収リストから外す' : '回収リストに入れる' }}</button>
                              <button class="btn-secondary btn-sm" :disabled="saving" :data-testid="'payout-edit-exclude-' + r.code" @click="toggleExcluded(r)">{{ r.state === 'excluded' || (r.override && r.override.excluded) ? '除外を解除する' : '除外する' }}</button>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <details class="mt-4">
          <summary class="text-sm text-gray" style="cursor:pointer">この画面の見方</summary>
          <div class="text-sm text-gray" style="margin-top:8px;line-height:1.7">
            <p>人数は送金明細の入金額から逆算した値です。「要確認」の予約は、理由を見て人数を手入力(メモ必須)するか、除外してください。要確認が残っていると申告を確定できません。</p>
            <p>「回収候補」は、解決の受取金だけがある予約です。回収リストに入れると集計の対象になります。絞り込みの「解決の受取金」には、回収候補・解決の受取金のみ・回収リストに入れた予約が出ます。</p>
          </div>
        </details>
      </template>
    </template>

    <!-- 手動調整 -->
    <template v-else>
      <div v-if="adjError" class="alert alert-error" data-testid="payout-adj-error">{{ adjError }}</div>
      <div class="card">
        <div class="card-header">
          <h2>手動調整</h2>
          <button class="btn-primary btn-sm" data-testid="payout-adj-add" @click="openAdjForm()">+ 追加</button>
        </div>
        <div class="card-body" style="padding:0">
          <div v-if="adjLoading" class="empty-state" data-testid="payout-adj-loading"><p>読み込み中...</p></div>
          <div v-else-if="payoutStore.adjustments.length === 0" class="empty-state" data-testid="payout-adj-empty"><p>手動調整はありません</p></div>
          <div v-else class="table-wrapper">
            <table data-testid="payout-adj-table">
              <thead><tr><th>施設</th><th>開始日</th><th>終了日</th><th class="num">人数</th><th>メモ</th><th></th></tr></thead>
              <tbody>
                <tr v-for="a in payoutStore.adjustments" :key="a.id" :data-testid="'payout-adj-row-' + a.id">
                  <td>{{ facilityName(a.facilityId) }}</td>
                  <td>{{ a.startDate }}</td>
                  <td>{{ a.endDate }}</td>
                  <td class="num">{{ fmtNum(a.persons) }}</td>
                  <td class="text-sm">{{ a.memo }}</td>
                  <td style="text-align:right;white-space:nowrap">
                    <button class="btn-secondary btn-sm" :data-testid="'payout-adj-edit-' + a.id" @click="openAdjForm(a)">編集</button>
                    <button class="btn-danger btn-sm" style="margin-left:4px" :data-testid="'payout-adj-delete-' + a.id" @click="adjDeleteTarget = a">削除</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <details class="mt-4">
        <summary class="text-sm text-gray" style="cursor:pointer">手動調整について</summary>
        <p class="text-sm text-gray" style="margin-top:8px;line-height:1.7">送金明細に出ない宿泊を、施設と期間(終了日は宿泊しない日)と人数で加算します。課税開始日より前の分は数えません。</p>
      </details>
    </template>

    <!-- 手動調整フォーム -->
    <div v-if="adjForm" class="modal-overlay" data-testid="payout-adj-form">
      <div class="modal">
        <h3>{{ adjForm.id ? '手動調整の編集' : '手動調整の追加' }}</h3>
        <div v-if="adjFormError" class="alert alert-error" data-testid="payout-adj-form-error">{{ adjFormError }}</div>
        <form @submit.prevent="saveAdj">
          <div class="form-group">
            <label>施設 <span class="required">*</span></label>
            <select v-model="adjForm.facilityId" data-testid="payout-adj-facility">
              <option value="">選択してください</option>
              <option v-for="f in clientFacilities" :key="f.id" :value="f.id">{{ f.facilityName }}</option>
            </select>
          </div>
          <div class="form-group"><label>開始日 <span class="required">*</span></label><input v-model="adjForm.startDate" type="date" data-testid="payout-adj-start" /></div>
          <div class="form-group"><label>終了日 <span class="required">*</span></label><input v-model="adjForm.endDate" type="date" data-testid="payout-adj-end" /></div>
          <div class="form-group"><label>人数(1〜999) <span class="required">*</span></label><input v-model.number="adjForm.persons" type="number" min="1" max="999" class="input-small" data-testid="payout-adj-persons" /></div>
          <div class="form-group"><label>メモ</label><input v-model="adjForm.memo" maxlength="200" data-testid="payout-adj-memo" /></div>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" :disabled="adjSaving" data-testid="payout-adj-cancel" @click="adjForm = null">キャンセル</button>
            <button type="submit" class="btn-primary" :disabled="adjSaving" data-testid="payout-adj-save">{{ adjSaving ? '保存中...' : '保存' }}</button>
          </div>
        </form>
      </div>
    </div>

    <ConfirmDialog
      v-if="adjDeleteTarget"
      title="手動調整を削除します"
      ok-label="削除する"
      danger
      :busy="adjSaving"
      @ok="deleteAdj"
      @cancel="adjDeleteTarget = null"
    >
      <p>{{ facilityName(adjDeleteTarget.facilityId) }} / {{ adjDeleteTarget.startDate }} ~ {{ adjDeleteTarget.endDate }} / {{ adjDeleteTarget.persons }}人の調整を削除します。</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.filter-row { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; justify-content: space-between; }
.filter-buttons { display: flex; flex-wrap: wrap; gap: 6px; }
.num { text-align: right; white-space: nowrap; }
.mono { font-family: var(--font-mono, ui-monospace, monospace); font-size: 13px; }
.row-review { background: #fffbeb; }
.detail-row > td { background: var(--color-gray-50); padding: 16px 20px; }
.detail-sticky table { min-width: 0; }
.detail-sticky table th, .detail-sticky table td { padding: 6px 5px; font-size: 12px; }
.detail-sticky { position: sticky; left: 0; width: min(calc(100vw - 88px), 900px); }
.detail-grid { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 24px; }
.sub-h { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
@media (max-width: 900px) { .detail-grid { grid-template-columns: minmax(0, 1fr); } }
.res-table { font-size: 13px; }
.res-table th, .res-table td { padding-left: 6px; padding-right: 6px; }
.period-cell { white-space: normal; min-width: 96px; max-width: 100px; }
.flags-cell { white-space: normal; max-width: 150px; }
.fac-cell { white-space: normal; min-width: 90px; max-width: 110px; }
</style>
