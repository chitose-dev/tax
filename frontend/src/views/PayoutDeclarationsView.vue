<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useMasterStore } from '@/stores/master'
import { usePayoutStore } from '@/stores/payout'
import { getQuarterMonths } from '@/utils/quarter'
import { fmtNum, fmtYen, normYm, ymLabel, fmtDateTime, errorMessage } from '@/utils/payout-labels'
import { monthRangeLabel, batchPeriodLabel, buildPeriodRows, buildExpected, pickDefaultPeriod, missingImportMonths, nextMonthToImport } from '@/utils/payout-ui'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'

const authStore = useAuthStore()
const masterStore = useMasterStore()
const payoutStore = usePayoutStore()

const selectedClientId = ref(authStore.clientId || '')
const loading = ref(false)
const loadError = ref('')
const actionError = ref('')
const notice = ref('')
const busy = ref(false)

const periodType = ref('quarterly') // 既定は3か月
const periodKey = ref('')
const facilityFilter = ref('')
const dialog = ref(null) // 'confirm' | 'cancel'
const confirmSnapshot = ref([]) // 確認ダイアログに表示した 施設×月 の行(確定リクエストの expected もここから作る)
const cancelTarget = ref(null)

const data = computed(() => payoutStore.declarations)
const asOf = computed(() => data.value?.asOf || null)
const asOfYm = computed(() => (asOf.value ? asOf.value.slice(0, 7) : ''))

function facility(id) { return masterStore.facilities.find(f => f.id === id) }
function facilityName(id) { return facility(id)?.facilityName || id }
function qStart(id) { return facility(id)?.quarterStartMonth ?? 12 }

// 確定の対象になるのは有効な施設だけ(マスターに有効な施設がある事業者では、それと突き合わせる)
const facilityOptions = computed(() => {
  const ids = [...new Set((data.value?.months || []).map(m => m.facilityId))]
  const active = masterStore.facilities.filter(f => f.clientId === selectedClientId.value && f.isActive !== false)
  const known = active.length > 0 ? ids.filter(id => active.some(f => f.id === id)) : ids
  return known.map(id => ({ id, name: facilityName(id) }))
})

// ---- 期間の選択肢 ----
const MIN_YEAR = 2026
const monthOptions = computed(() => {
  if (!asOfYm.value) return []
  const out = []
  let [y, m] = [MIN_YEAR, 7]
  const [ay, am] = asOfYm.value.split('-').map(Number)
  while (y < ay || (y === ay && m <= am)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m++; if (m > 12) { m = 1; y++ }
  }
  return out.reverse()
})

// 3か月は、代表の施設(絞り込み中の施設、なければ最初の施設)の四半期開始月で月を並べる
const refFacilityId = computed(() => facilityFilter.value || facilityOptions.value[0]?.id || '')

function quarterMonthsFor(yq, fid) {
  return getQuarterMonths(yq, fid ? qStart(fid) : 12).map(normYm)
}

const quarterOptions = computed(() => {
  if (!asOfYm.value) return []
  const [ay] = asOfYm.value.split('-').map(Number)
  const out = []
  for (let y = MIN_YEAR; y <= ay + 1; y++) {
    for (let q = 1; q <= 4; q++) {
      const yq = `${y}-Q${q}`
      const ms = quarterMonthsFor(yq, refFacilityId.value)
      if (ms.length !== 3 || ms[0] > asOfYm.value || ms[2] < '2026-07') continue
      out.push({ value: yq, label: monthRangeLabel(ms), months: ms })
    }
  }
  return out.reverse()
})

const periodOptions = computed(() =>
  periodType.value === 'quarterly'
    ? quarterOptions.value.map(q => ({ value: q.value, label: q.label }))
    : monthOptions.value.map(m => ({ value: m, label: ymLabel(m) }))
)

// 確定済みの月(絞り込み中の施設があればその施設の分)
const confirmedMonths = computed(() => new Set(
  (data.value?.months || [])
    .filter(m => m.confirmed && (!facilityFilter.value || m.facilityId === facilityFilter.value))
    .map(m => normYm(m.stayMonth))
))

// 既定の選択は「確定できる最新の期間」(最終月が取込済みで未確定のうち最新。無ければ最新の期間)
function selectDefaultPeriod() {
  const opts = periodType.value === 'quarterly'
    ? quarterOptions.value.map(q => ({ value: q.value, months: q.months }))
    : monthOptions.value.map(m => ({ value: m, months: [m] }))
  periodKey.value = pickDefaultPeriod(opts, asOfYm.value, confirmedMonths.value)
}

// 期間に含まれる(施設, 月)だけ
function monthsOfPeriodFor(fid) {
  if (periodType.value === 'monthly') return [periodKey.value]
  return quarterMonthsFor(periodKey.value, fid)
}

// 期間の全月 × 対象の施設。サーバーに行が無い組み合わせは 0 人泊で補う(確定時の照合と同じ範囲)
const rows = computed(() => {
  if (!periodKey.value) return []
  const ids = facilityFilter.value ? [facilityFilter.value] : facilityOptions.value.map(f => f.id)
  return buildPeriodRows({ months: data.value?.months || [], facilityIds: ids, periodMonthsFor: monthsOfPeriodFor })
    .sort((a, b) => facilityName(a.facilityId).localeCompare(facilityName(b.facilityId)) || a.ym.localeCompare(b.ym))
})

const recoveryCount = computed(() => Number(data.value?.recoveryCandidateCount) || 0)

// 期間の表示(生のキーは出さない)
const periodLabel = computed(() => {
  if (!periodKey.value) return '期間'
  if (periodType.value === 'monthly') return ymLabel(periodKey.value)
  return quarterOptions.value.find(q => q.value === periodKey.value)?.label || monthRangeLabel(monthsOfPeriodFor(refFacilityId.value))
})

const totals = computed(() => ({
  personNights: rows.value.reduce((s, r) => s + (Number(r.current?.personNights) || 0), 0),
  taxAmount: rows.value.reduce((s, r) => s + (Number(r.current?.taxAmount) || 0), 0),
  review: rows.value.reduce((s, r) => s + (Number(r.needsReviewCount) || 0), 0),
}))

const lastMonthOfPeriod = computed(() => {
  if (!periodKey.value) return ''
  if (periodType.value === 'monthly') return periodKey.value
  const ids = facilityFilter.value ? [facilityFilter.value] : facilityOptions.value.map(f => f.id)
  const lasts = ids.map(id => monthsOfPeriodFor(id).slice(-1)[0]).filter(Boolean)
  return lasts.sort().slice(-1)[0] || ''
})

const anyConfirmed = computed(() => rows.value.some(r => r.confirmed))

// 期間内の未取込の月(確定条件と同じ範囲。課税開始月より前は不要)
const missingMonths = computed(() => {
  const ids = facilityFilter.value ? [facilityFilter.value] : facilityOptions.value.map(f => f.id)
  if (!periodKey.value || ids.length === 0) return []
  const periodMonths = [...new Set(ids.flatMap(monthsOfPeriodFor))]
  const starts = ids.map(id => String(facility(id)?.taxStartDate || '2026-07-01').slice(0, 7))
  return missingImportMonths({
    importMonths: payoutStore.imports.filter(i => !i.partial).map(i => i.payoutMonth),
    periodMonths,
    taxStartYm: starts.sort()[0],
  })
})

// 期間の最終月の翌月分が未取込(月末日チェックイン分が入っていない)。確定は止めない
const nextMonthMissing = computed(() => {
  if (!lastMonthOfPeriod.value || lastMonthOfPeriod.value > asOfYm.value || anyConfirmed.value) return ''
  return nextMonthToImport({
    importMonths: payoutStore.imports.map(i => i.payoutMonth),
    lastMonth: lastMonthOfPeriod.value,
  })
})

const confirmBlock = computed(() => {
  if (rows.value.length === 0) return '対象の施設・月がありません'
  if (lastMonthOfPeriod.value > asOfYm.value) return '期間の最終月の送金明細が取り込まれていません'
  if (missingMonths.value.length > 0) return `送金明細が取り込まれていない月があります: ${missingMonths.value.map(ymLabel).join('、')}`
  if (anyConfirmed.value) return '確定済みの月が含まれています'
  if (totals.value.review > 0) return '要確認の予約が残っています'
  return ''
})

// ---- 確定 ----
function confirmBody() {
  const body = { clientId: selectedClientId.value, periodType: periodType.value }
  if (periodType.value === 'monthly') body.yearMonth = periodKey.value
  else body.yearQuarter = periodKey.value
  if (facilityFilter.value) body.facilityIds = [facilityFilter.value]
  return body
}

function openConfirm() {
  confirmSnapshot.value = rows.value.map(r => ({ ...r }))
  dialog.value = 'confirm'
}

async function doConfirm() {
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    // 確認ダイアログに表示した 施設×月 の人泊を一緒に送る(最新でなければサーバーが 409 を返す)
    await payoutStore.confirmDeclaration({ ...confirmBody(), expected: buildExpected(confirmSnapshot.value) })
    dialog.value = null
    notice.value = '申告を確定しました。出力画面から月計表PDFとeLTAX CSVを出力できます。'
    await reload()
  } catch (e) {
    dialog.value = null
    actionError.value = errorMessage(e, '確定に失敗しました')
    if (e?.status === 409) {
      actionError.value = '表示中の内容が最新ではありません。画面を読み込み直して確認してください'
      await reload() // 最新の数字で一覧を読み直す
    }
  } finally {
    busy.value = false
  }
}

// ---- 取消 ----
const batches = computed(() => data.value?.batches || [])
function batchId(b) { return b.id ?? b.batchId }
const latestConfirmed = computed(() => {
  const list = batches.value.filter(b => b.status === 'confirmed')
  if (!list.length) return null
  return [...list].sort((a, b) => String(b.confirmedAt || '').localeCompare(String(a.confirmedAt || '')))[0]
})
const history = computed(() =>
  [...batches.value].sort((a, b) => String(b.confirmedAt || '').localeCompare(String(a.confirmedAt || '')))
)

function batchLabel(b) {
  return batchPeriodLabel(b)
}
function batchFacilities(b) {
  return (b.facilityIds || []).map(facilityName).join('、')
}

async function doCancel() {
  const b = cancelTarget.value
  if (!b) return
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    await payoutStore.cancelDeclaration(selectedClientId.value, batchId(b))
    dialog.value = null
    cancelTarget.value = null
    notice.value = '確定を取り消しました。'
    await reload()
  } catch (e) {
    dialog.value = null
    actionError.value = errorMessage(e, '取消に失敗しました')
  } finally {
    busy.value = false
  }
}

// ---- 修正候補 ----
const corrections = computed(() =>
  (data.value?.months || []).filter(m => m.diff).map(m => ({ ...m, ym: normYm(m.stayMonth) }))
    .sort((a, b) => a.ym.localeCompare(b.ym))
)

async function reload() {
  const cid = selectedClientId.value
  if (!cid) { payoutStore.declarations = null; return }
  loading.value = true
  loadError.value = ''
  try {
    await Promise.all([payoutStore.loadDeclarations(cid), payoutStore.loadImports(cid)])
    if (cid !== selectedClientId.value) return // 読み込み中に事業者を切り替えた
    if (!periodOptions.value.some(o => o.value === periodKey.value)) selectDefaultPeriod()
  } catch (e) {
    if (cid === selectedClientId.value) loadError.value = errorMessage(e, '申告の状況を読み込めませんでした')
  } finally {
    if (cid === selectedClientId.value) loading.value = false
  }
}

// 事業者を切り替えたら、前の事業者の表示を消してから読み込む
watch(selectedClientId, () => { periodKey.value = ''; facilityFilter.value = ''; notice.value = ''; actionError.value = ''; payoutStore.clearLoaded(); reload() })
watch(periodType, () => selectDefaultPeriod())
watch(facilityFilter, () => { if (!periodOptions.value.some(o => o.value === periodKey.value)) selectDefaultPeriod() })
onMounted(reload)
</script>

<template>
  <div data-testid="payout-declarations">
    <div class="page-header">
      <h1>申告確定(送金明細)</h1>
      <p>施設ごと・宿泊月ごとの人泊と税額を確認して、申告を確定します</p>
    </div>

    <div v-if="authStore.isAdmin" class="card mb-4">
      <div class="card-body">
        <div class="form-group" style="max-width:300px;margin-bottom:0">
          <label>事業者</label>
          <select v-model="selectedClientId" data-testid="payout-decl-client-select">
            <option value="">選択してください</option>
            <option v-for="c in masterStore.clients" :key="c.id" :value="c.id">{{ c.clientName }}</option>
          </select>
        </div>
      </div>
    </div>

    <div v-if="!selectedClientId" class="card"><div class="card-body empty-state"><p>事業者を選択してください</p></div></div>

    <template v-else>
      <div v-if="loadError" class="alert alert-error" data-testid="payout-decl-error">{{ loadError }}</div>
      <div v-if="actionError" class="alert alert-error" data-testid="payout-decl-action-error">{{ actionError }}</div>
      <div v-if="notice" class="alert alert-success" data-testid="payout-decl-notice">{{ notice }}</div>

      <div v-if="loading && !data && !loadError" class="card"><div class="card-body empty-state" data-testid="payout-decl-loading"><p>読み込み中...</p></div></div>

      <div v-else-if="!loadError && data && !asOf" class="card">
        <div class="card-body empty-state" data-testid="payout-decl-empty">
          <p>送金明細が取り込まれていません。</p>
          <router-link to="/import" class="text-sm">取込画面へ</router-link>
        </div>
      </div>

      <template v-else-if="!loadError && data">
        <div class="card mb-4">
          <div class="card-body">
            <div class="filters">
              <div class="form-group">
                <label>確定の単位</label>
                <select v-model="periodType" data-testid="payout-decl-period-type">
                  <option value="quarterly">3か月</option>
                  <option value="monthly">1か月</option>
                </select>
              </div>
              <div class="form-group">
                <label>期間</label>
                <select v-model="periodKey" data-testid="payout-decl-period">
                  <option v-for="o in periodOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
                </select>
              </div>
              <div class="form-group">
                <label>施設</label>
                <select v-model="facilityFilter" data-testid="payout-decl-facility">
                  <option value="">すべての施設</option>
                  <option v-for="f in facilityOptions" :key="f.id" :value="f.id">{{ f.name }}</option>
                </select>
              </div>
            </div>
            <p class="text-sm text-gray" data-testid="payout-decl-asof">判定基準日: {{ asOf }}(1か月分を取り込み済みの最新の送金月の末日)</p>
          </div>
        </div>

        <div class="card mb-4">
          <div class="card-header">
            <h2 data-testid="payout-decl-period-title">{{ periodLabel }}の状況</h2>
            <div class="flex gap-2 items-center">
              <span v-if="confirmBlock" class="text-sm text-gray" data-testid="payout-decl-block-reason">{{ confirmBlock }}</span>
              <button class="btn-primary" data-testid="payout-decl-confirm" :disabled="!!confirmBlock || busy" @click="openConfirm">確定する</button>
            </div>
          </div>
          <div v-if="nextMonthMissing" class="alert alert-warning" style="margin:0 16px 12px" data-testid="payout-decl-next-month-note">
            {{ ymLabel(nextMonthMissing) }}分の送金明細がまだ取り込まれていません。月末日にチェックインした予約の入金は翌月の明細に載るため、{{ ymLabel(nextMonthMissing) }}分(月の途中まででかまいません)を取り込んでから確定してください。
          </div>
          <div v-if="recoveryCount > 0" class="alert alert-warning" style="margin:0 16px 12px" data-testid="payout-decl-recovery-note">
            回収候補の予約が {{ recoveryCount }} 件あります。回収リストに入れるか確認してください。<router-link to="/payout/reservations">予約一覧へ</router-link>
          </div>
          <div class="card-body" style="padding:0">
            <div v-if="rows.length === 0" class="empty-state" data-testid="payout-decl-rows-empty"><p>この期間の施設・月のデータがありません</p></div>
            <div v-else class="table-wrapper">
              <table data-testid="payout-decl-table">
                <thead>
                  <tr><th>施設</th><th>宿泊月</th><th class="num">人泊</th><th class="num">税額</th><th>確定状況</th><th class="num">要確認</th></tr>
                </thead>
                <tbody>
                  <tr v-for="r in rows" :key="r.facilityId + r.ym" :data-testid="'payout-decl-row-' + r.facilityId + '-' + r.ym">
                    <td>{{ facilityName(r.facilityId) }}</td>
                    <td>{{ ymLabel(r.ym) }}</td>
                    <td class="num">{{ fmtNum(r.current?.personNights) }}</td>
                    <td class="num">{{ fmtYen(r.current?.taxAmount) }}</td>
                    <td>
                      <template v-if="r.confirmed">
                        <span class="badge badge-confirmed">確定済</span>
                        <span class="text-sm text-gray"> {{ fmtDateTime(r.confirmed.confirmedAt) }}</span>
                      </template>
                      <span v-else class="badge badge-draft">未確定</span>
                    </td>
                    <td class="num">
                      <span v-if="r.needsReviewCount > 0" class="badge badge-processing">{{ r.needsReviewCount }}件</span>
                      <span v-else class="text-gray">0</span>
                    </td>
                  </tr>
                  <tr class="total-row" data-testid="payout-decl-total">
                    <td colspan="2">合計</td>
                    <td class="num">{{ fmtNum(totals.personNights) }}</td>
                    <td class="num">{{ fmtYen(totals.taxAmount) }}</td>
                    <td></td>
                    <td class="num">{{ totals.review }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="totals.review > 0" class="text-sm" style="padding:12px 16px">
              要確認の予約が残っています。<router-link to="/payout/reservations">予約一覧</router-link>で確認してください。
            </p>
          </div>
        </div>

        <!-- 取消 -->
        <div v-if="latestConfirmed" class="card mb-4" data-testid="payout-decl-latest">
          <div class="card-header">
            <h2>確定済みの最新分</h2>
            <button class="btn-danger btn-sm" data-testid="payout-decl-cancel" :disabled="busy" @click="cancelTarget = latestConfirmed; dialog = 'cancel'">取り消す</button>
          </div>
          <div class="card-body text-sm">
            {{ batchLabel(latestConfirmed) }} / {{ batchFacilities(latestConfirmed) }} / {{ fmtDateTime(latestConfirmed.confirmedAt) }}
            <p class="text-gray mt-2">取り消せるのは、直近に確定した分だけです。</p>
          </div>
        </div>

        <!-- 修正候補 -->
        <div class="card mb-4">
          <div class="card-header"><h2>修正候補</h2></div>
          <div class="card-body" style="padding:0">
            <div v-if="corrections.length === 0" class="empty-state" data-testid="payout-corrections-empty"><p>確定後に変わった数字はありません</p></div>
            <div v-else class="table-wrapper">
              <table data-testid="payout-corrections-table">
                <thead><tr><th>施設</th><th>宿泊月</th><th class="num">確定済み 人泊</th><th class="num">現在 人泊</th><th class="num">人泊の差</th><th class="num">税額の差</th></tr></thead>
                <tbody>
                  <tr v-for="c in corrections" :key="c.facilityId + c.ym" :data-testid="'payout-correction-' + c.facilityId + '-' + c.ym">
                    <td>{{ facilityName(c.facilityId) }}</td>
                    <td>{{ ymLabel(c.ym) }}</td>
                    <td class="num">{{ fmtNum(c.confirmed?.personNights) }}</td>
                    <td class="num">{{ fmtNum(c.current?.personNights) }}</td>
                    <td class="num">{{ fmtNum(c.diff.personNights) }}</td>
                    <td class="num">{{ fmtYen(c.diff.taxAmount) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <details style="padding:8px 16px 12px">
              <summary class="text-sm text-gray" style="cursor:pointer">修正候補について</summary>
              <p class="text-sm text-gray" style="margin-top:8px">確定済みの数字は変わりません。確定後の取込や修正で現在値と差が出た分を、参考として表示します。</p>
            </details>
          </div>
        </div>

        <!-- 履歴 -->
        <div class="card">
          <div class="card-header"><h2>履歴</h2></div>
          <div class="card-body" style="padding:0">
            <div v-if="history.length === 0" class="empty-state" data-testid="payout-history-empty"><p>確定の履歴はありません</p></div>
            <div v-else class="table-wrapper">
              <table data-testid="payout-history-table">
                <thead><tr><th>内容</th><th>施設</th><th>状態</th><th>確定日時</th><th>取消日時</th></tr></thead>
                <tbody>
                  <tr v-for="b in history" :key="batchId(b)" :data-testid="'payout-history-row-' + batchId(b)">
                    <td>{{ batchLabel(b) }}</td>
                    <td class="text-sm">{{ batchFacilities(b) }}</td>
                    <td><span :class="['badge', b.status === 'confirmed' ? 'badge-confirmed' : 'badge-draft']">{{ b.status === 'confirmed' ? '確定' : '取消' }}</span></td>
                    <td class="text-sm text-gray">{{ fmtDateTime(b.confirmedAt) }}</td>
                    <td class="text-sm text-gray">{{ fmtDateTime(b.cancelledAt) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </template>
    </template>

    <ConfirmDialog v-if="dialog === 'confirm'" title="申告を確定します" ok-label="確定する" :busy="busy" @ok="doConfirm" @cancel="dialog = null">
      <p>{{ periodLabel }}分の人泊と税額を確定し、数字を固定します。</p>
      <div class="table-wrapper" style="margin-top:8px;max-height:260px;overflow:auto">
        <table class="confirm-table" data-testid="payout-decl-confirm-table">
          <thead><tr><th>施設</th><th>宿泊月</th><th class="num">人泊</th><th class="num">税額</th></tr></thead>
          <tbody>
            <tr v-for="r in confirmSnapshot" :key="r.facilityId + r.ym" :data-testid="'payout-decl-confirm-row-' + r.facilityId + '-' + r.ym">
              <td>{{ facilityName(r.facilityId) }}</td>
              <td>{{ ymLabel(r.ym) }}</td>
              <td class="num">{{ fmtNum(r.current?.personNights) }}</td>
              <td class="num">{{ fmtYen(r.current?.taxAmount) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p style="margin-top:8px" data-testid="payout-decl-confirm-total">人泊 {{ fmtNum(confirmSnapshot.reduce((s, r) => s + (Number(r.current?.personNights) || 0), 0)) }} / 税額 {{ fmtYen(confirmSnapshot.reduce((s, r) => s + (Number(r.current?.taxAmount) || 0), 0)) }}({{ confirmSnapshot.length }}件の施設・月)</p>
      <div v-if="nextMonthMissing" class="alert alert-warning" style="margin-top:8px" data-testid="payout-decl-confirm-next-month-note">
        {{ ymLabel(nextMonthMissing) }}分の送金明細が未取込です。月末日にチェックインした予約はこの確定に含まれません。
      </div>
      <div v-if="recoveryCount > 0" class="alert alert-warning" style="margin-top:8px" data-testid="payout-decl-confirm-recovery-note">
        回収候補の予約が {{ recoveryCount }} 件あります。回収リストに入れるか確認してください。<router-link to="/payout/reservations">予約一覧へ</router-link>
      </div>
      <p style="margin-top:8px">確定後に取込や修正があっても、確定した数字は変わりません。取り消せるのは直近の確定分だけです。</p>
    </ConfirmDialog>

    <ConfirmDialog v-if="dialog === 'cancel'" title="確定を取り消します" ok-label="取り消す" danger :busy="busy" @ok="doCancel" @cancel="dialog = null; cancelTarget = null">
      <p>{{ cancelTarget ? batchLabel(cancelTarget) : '' }}({{ cancelTarget ? batchFacilities(cancelTarget) : '' }})の確定を取り消し、保存した集計を削除します。</p>
      <p v-if="cancelTarget && cancelTarget.hasExported" style="margin-top:8px" data-testid="payout-decl-cancel-exported-warning">この確定分はeLTAX用CSVを出力済みです。すでに申告に使った場合、取り消すと申告した数字と合わなくなります。</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.filters { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.confirm-table { min-width: 0; }
.num { text-align: right; white-space: nowrap; }
.total-row { font-weight: 700; background: var(--color-gray-50); }
</style>
