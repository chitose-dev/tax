<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useMasterStore } from '@/stores/master'
import { usePayoutStore } from '@/stores/payout'
import { readPayoutFile } from '@/utils/payout-csv'
import { errorMessage, fmtNum, ymLabel, fmtDateTime } from '@/utils/payout-labels'
import { errorLineLabel } from '@/utils/payout-ui'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'

const authStore = useAuthStore()
const masterStore = useMasterStore()
const payoutStore = usePayoutStore()

const selectedClientId = ref(authStore.clientId || '')
const fileName = ref('')
const isReading = ref(false)
const isBusy = ref(false)
const error = ref('')
const preview = ref(null)
const result = ref(null)
const warnAck = ref(false)
const dragOver = ref(false)
const fileInput = ref(null)

const dialog = ref(null) // 'replace' | 'cancelImport'
const cancelTarget = ref(null)

const listLoading = ref(false)
const listError = ref('')

function facilityName(id) {
  return masterStore.facilities.find(f => f.id === id)?.facilityName || id
}

const hasReplace = computed(() => (preview.value?.months || []).some(m => m.replaces))
const errorTotal = computed(() => {
  const p = preview.value
  if (!p) return 0
  return p.errorCount ?? p.errorsTotal ?? p.totalErrors ?? (p.errors || []).length
})
const hasWarnings = computed(() => (preview.value?.warnings || []).length > 0)
// 置き換えで取込済みの行が減る警告は、他の警告より目立つ位置に出す(確認チェックの対象には全警告を含む)
const shrinkWarnings = computed(() => (preview.value?.warnings || []).filter(w => w.code === 'REPLACE_SHRINKS'))
const otherWarnings = computed(() => (preview.value?.warnings || []).filter(w => w.code !== 'REPLACE_SHRINKS'))
const canImport = computed(() => {
  const p = preview.value
  if (!p || !p.ok || isBusy.value) return false
  if (hasWarnings.value && !warnAck.value) return false
  return true
})

function resetFlow() {
  fileName.value = ''
  preview.value = null
  result.value = null
  error.value = ''
  warnAck.value = false
  payoutStore.clearPendingUpload()
  if (fileInput.value) fileInput.value.value = ''
}

async function handleFile(file) {
  if (!file) return
  error.value = ''
  result.value = null
  preview.value = null
  warnAck.value = false
  if (!selectedClientId.value) {
    error.value = '事業者を選択してください'
    return
  }
  isReading.value = true
  try {
    const { fileName: name, rows } = await readPayoutFile(file)
    fileName.value = name
    payoutStore.setPendingUpload(selectedClientId.value, name, rows)
    preview.value = await payoutStore.preview()
  } catch (e) {
    payoutStore.clearPendingUpload()
    fileName.value = ''
    error.value = errorMessage(e, 'ファイルの確認に失敗しました')
  } finally {
    isReading.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

function onFileInput(e) { handleFile(e.target.files[0]) }
function onDrop(e) { dragOver.value = false; handleFile(e.dataTransfer.files[0]) }

function startImport() {
  if (!canImport.value) return
  if (hasReplace.value) { dialog.value = 'replace'; return }
  doImport(false)
}

async function doImport(replace) {
  isBusy.value = true
  error.value = ''
  try {
    result.value = await payoutStore.runImport(replace)
    preview.value = null
    dialog.value = null
    await loadList()
  } catch (e) {
    dialog.value = null
    if (e.status === 409) {
      // 取込直前に既存の送金月が見つかった: プレビューを取り直して置換の確認へ進ませる
      error.value = errorMessage(e, '同じ送金月が既に取り込まれています。内容を確認してください。')
      try { preview.value = await payoutStore.preview() } catch { /* ignore */ }
    } else {
      error.value = errorMessage(e, '取込に失敗しました')
    }
  } finally {
    isBusy.value = false
  }
}

async function loadList() {
  const cid = selectedClientId.value
  if (!cid) { payoutStore.imports = []; return }
  listLoading.value = true
  listError.value = ''
  try {
    await payoutStore.loadImports(cid)
  } catch (e) {
    // 読み込み中に事業者を切り替えた場合、前の事業者の失敗は表示しない
    if (cid === selectedClientId.value) listError.value = errorMessage(e, '取込済みの一覧を読み込めませんでした')
  } finally {
    if (cid === selectedClientId.value) listLoading.value = false
  }
}

function askCancelImport(item) {
  cancelTarget.value = item
  dialog.value = 'cancelImport'
}

async function doCancelImport() {
  const item = cancelTarget.value
  if (!item) return
  isBusy.value = true
  listError.value = ''
  try {
    await payoutStore.deleteImport(selectedClientId.value, item.id)
    dialog.value = null
    cancelTarget.value = null
    await loadList()
  } catch (e) {
    dialog.value = null
    listError.value = errorMessage(e, '取込の取消に失敗しました')
  } finally {
    isBusy.value = false
  }
}

const sortedImports = computed(() =>
  [...payoutStore.imports].sort((a, b) => String(b.payoutMonth).localeCompare(String(a.payoutMonth)))
)

onMounted(loadList)
watch(selectedClientId, () => { resetFlow(); payoutStore.clearLoaded(); loadList() })
</script>

<template>
  <div data-testid="payout-import">
    <div v-if="error" class="alert alert-error" data-testid="payout-import-error">{{ error }}</div>

    <!-- 取込結果 -->
    <div v-if="result" class="card mb-4" data-testid="payout-import-done">
      <div class="card-body">
        <div class="alert alert-success" style="margin-bottom:12px">送金明細を取り込みました。</div>
        <ul class="plain-list">
          <li v-for="im in (result.imports || [])" :key="im.id || im.payoutMonth">
            {{ ymLabel(im.payoutMonth) }}分: <template v-if="im.rowCount === 0">宿泊税の入金なし</template><template v-else>{{ fmtNum(im.rowCount) }}行・予約 {{ fmtNum(im.codeCount) }}件</template>
          </li>
        </ul>
        <div class="flex gap-2 mt-4">
          <router-link to="/payout/reservations" class="btn-primary btn-sm" data-testid="payout-import-goto-reservations">予約一覧を開く</router-link>
          <button class="btn-secondary btn-sm" data-testid="payout-import-another" @click="resetFlow">続けて取り込む</button>
        </div>
      </div>
    </div>

    <!-- ファイル選択 -->
    <div v-if="!preview && !result" class="card mb-4">
      <div class="card-body">
        <div v-if="authStore.isAdmin" class="form-group">
          <label>事業者を選択 <span class="required">*</span></label>
          <select v-model="selectedClientId" data-testid="payout-client-select">
            <option value="">選択してください</option>
            <option v-for="c in masterStore.clients" :key="c.id" :value="c.id">{{ c.clientName }}</option>
          </select>
        </div>
        <div
          class="dropzone"
          :class="{ 'dropzone-active': dragOver }"
          data-testid="payout-dropzone"
          @dragover.prevent="dragOver = true"
          @dragleave="dragOver = false"
          @drop.prevent="onDrop"
          @click="fileInput && fileInput.click()"
        >
          <div v-if="isReading" data-testid="payout-reading">確認中...</div>
          <div v-else>
            <p style="font-size:32px;margin-bottom:8px">+</p>
            <p>送金明細のCSVファイルをここにドロップ</p>
            <p class="text-sm text-gray">またはクリックしてファイルを選択</p>
          </div>
        </div>
        <input ref="fileInput" type="file" accept=".csv,text/csv" hidden data-testid="payout-file-input" @change="onFileInput" />
        <details class="mt-4">
          <summary class="text-sm text-gray" style="cursor:pointer">取込について</summary>
          <div class="text-sm text-gray" style="margin-top:8px;line-height:1.7">
            <p>Airbnb の送金明細(CSV)を、ブラウザの中で必要な列だけに絞ってから送信します。ゲスト名などの個人情報は送信されません。</p>
            <p>送金月ごとに取り込み、同じ送金月が既にある場合は丸ごと置き換えます。ファイルの中身はこの画面には表示しません。</p>
            <p>事前に「事業者設定」で自社の送金先名を登録してください。</p>
          </div>
        </details>
      </div>
    </div>

    <!-- 確認(プレビュー) -->
    <div v-if="preview" data-testid="payout-preview">
      <div class="card mb-4">
        <div class="card-header">
          <h2>取込内容の確認</h2>
          <button class="btn-secondary btn-sm" data-testid="payout-preview-reset" :disabled="isBusy" @click="resetFlow">別のファイルにする</button>
        </div>
        <div class="card-body">
          <p class="text-sm text-gray mb-4">ファイル: {{ fileName }}</p>

          <div v-if="!preview.ok" class="alert alert-error" data-testid="payout-preview-ng">
            取り込めないエラーがあります。ファイルを確認して、もう一度選択してください。
          </div>
          <div v-else class="alert alert-success" data-testid="payout-preview-ok">エラーはありません。</div>

          <!-- 置き換えで行が減る警告(目立つ位置) -->
          <div v-if="shrinkWarnings.length > 0" class="alert alert-error mb-4" data-testid="payout-preview-shrinks">
            <strong>置き換えると、取込済みの行が消えます。</strong>
            <ul class="plain-list">
              <li v-for="(w, i) in shrinkWarnings" :key="i" :data-testid="'payout-preview-shrink-' + (w.payoutMonth || i)">{{ w.message }}</li>
            </ul>
          </div>

          <!-- エラー -->
          <div v-if="(preview.errors || []).length > 0" class="mb-4" data-testid="payout-preview-errors">
            <h3 class="sub-h">エラー({{ fmtNum(errorTotal) }}件)</h3>
            <div class="table-wrapper">
              <table>
                <thead><tr><th style="width:90px">行</th><th>内容</th></tr></thead>
                <tbody>
                  <tr v-for="(er, i) in preview.errors" :key="i">
                    <td>{{ errorLineLabel(er.lineNo) }}</td>
                    <td class="text-sm">{{ er.message }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="errorTotal > preview.errors.length" class="text-sm text-gray mt-2">先頭 {{ preview.errors.length }}件を表示しています。</p>
          </div>

          <!-- 警告 -->
          <div v-if="otherWarnings.length > 0" class="mb-4" data-testid="payout-preview-warnings">
            <h3 class="sub-h">警告</h3>
            <ul class="plain-list">
              <li v-for="(w, i) in otherWarnings" :key="i" class="alert alert-warning" style="margin-bottom:6px">
                {{ w.message }}<span v-if="w.count != null">({{ fmtNum(w.count) }}件)</span>
              </li>
            </ul>
          </div>
          <p v-if="preview.skippedOtherClient > 0" class="text-sm text-gray mb-4" data-testid="payout-preview-skipped">
            他の事業者の施設に当たる行 {{ fmtNum(preview.skippedOtherClient) }}件は取り込みません。
          </p>

          <!-- 送金月ごと -->
          <div v-if="(preview.months || []).length > 0" class="mb-4">
            <h3 class="sub-h">送金月ごと</h3>
            <div class="table-wrapper">
              <table data-testid="payout-preview-months">
                <thead><tr><th>送金月</th><th>行数</th><th>予約数</th><th>既存の取込</th></tr></thead>
                <tbody>
                  <tr v-for="m in preview.months" :key="m.payoutMonth" :data-testid="'payout-preview-month-' + m.payoutMonth">
                    <td>{{ ymLabel(m.payoutMonth) }}<span v-if="m.partial" class="text-sm text-gray">(月の途中まで)</span></td>
                    <td v-if="m.rowCount === 0" colspan="2" data-testid="payout-preview-no-deposit">宿泊税の入金なし</td>
                    <template v-else>
                      <td>{{ fmtNum(m.rowCount) }}</td>
                      <td>{{ fmtNum(m.codeCount) }}</td>
                    </template>
                    <td>
                      <span v-if="m.replaces" class="badge badge-processing">置き換え(既存 {{ fmtNum(m.replaces.rowCount) }}行)</span>
                      <span v-else class="text-sm text-gray">新規</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- 施設ごと -->
          <div v-if="(preview.facilities || []).length > 0">
            <h3 class="sub-h">施設ごとの行数</h3>
            <div class="table-wrapper">
              <table data-testid="payout-preview-facilities">
                <thead><tr><th>施設</th><th>行数</th></tr></thead>
                <tbody>
                  <tr v-for="f in preview.facilities" :key="f.facilityId">
                    <td>{{ facilityName(f.facilityId) }}</td>
                    <td>{{ fmtNum(f.rowCount) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div v-if="preview.ok && hasWarnings" class="mb-4">
        <label class="checkbox" style="display:flex;gap:8px;align-items:center;font-size:14px">
          <input v-model="warnAck" type="checkbox" data-testid="payout-warn-ack" />
          警告の内容を確認しました
        </label>
      </div>

      <div v-if="preview.ok" style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn-secondary" :disabled="isBusy" @click="resetFlow">キャンセル</button>
        <button
          :class="hasReplace ? 'btn-danger' : 'btn-primary'"
          data-testid="payout-import-submit"
          :disabled="!canImport"
          @click="startImport"
        >{{ isBusy ? '取込中...' : (hasReplace ? '置き換えて取り込む' : '取り込む') }}</button>
      </div>
    </div>

    <!-- 取込済み一覧 -->
    <div class="card mt-4">
      <div class="card-header"><h2>取込済みの送金明細</h2></div>
      <div class="card-body" style="padding:0">
        <div v-if="listError" class="alert alert-error" style="margin:12px" data-testid="payout-imports-error">{{ listError }}</div>
        <div v-if="listLoading" class="empty-state" data-testid="payout-imports-loading"><p>読み込み中...</p></div>
        <div v-else-if="sortedImports.length === 0" class="empty-state" data-testid="payout-imports-empty"><p>取り込んだ送金明細はまだありません</p></div>
        <div v-else class="table-wrapper">
          <table data-testid="payout-imports-table">
            <thead><tr><th>送金月</th><th>ファイル名</th><th>行数</th><th>予約数</th><th>取込日時</th><th></th></tr></thead>
            <tbody>
              <tr v-for="im in sortedImports" :key="im.id" :data-testid="'payout-import-row-' + im.payoutMonth">
                <td>{{ ymLabel(im.payoutMonth) }}<span v-if="im.partial" class="text-sm text-gray" :data-testid="'payout-import-partial-' + im.payoutMonth">(月の途中まで)</span></td>
                <td class="text-sm">{{ im.fileName }}</td>
                <td>{{ fmtNum(im.rowCount) }}</td>
                <td>{{ fmtNum(im.codeCount) }}</td>
                <td class="text-sm text-gray">{{ fmtDateTime(im.createdAt) }}</td>
                <td style="text-align:right">
                  <button class="btn-danger btn-sm" :data-testid="'payout-import-cancel-' + im.payoutMonth" @click="askCancelImport(im)">取消</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <ConfirmDialog
      v-if="dialog === 'replace'"
      title="置き換えて取り込みます"
      ok-label="置き換えて取り込む"
      danger
      :busy="isBusy"
      @ok="doImport(true)"
      @cancel="dialog = null"
    >
      <p>既に取り込まれている送金月の内容を、このファイルの内容で丸ごと置き換えます。</p>
      <ul class="plain-list" style="margin-top:8px">
        <li v-for="m in (preview?.months || []).filter(x => x.replaces)" :key="m.payoutMonth">
          {{ ymLabel(m.payoutMonth) }}分: 既存 {{ fmtNum(m.replaces.rowCount) }}行 → {{ fmtNum(m.rowCount) }}行
        </li>
      </ul>
      <p style="margin-top:8px">確定済みの申告の数字は変わりません(差は「修正候補」として表示されます)。</p>
    </ConfirmDialog>

    <ConfirmDialog
      v-if="dialog === 'cancelImport'"
      title="取込を取り消します"
      ok-label="取り消す"
      danger
      :busy="isBusy"
      @ok="doCancelImport"
      @cancel="dialog = null; cancelTarget = null"
    >
      <p>{{ ymLabel(cancelTarget?.payoutMonth) }}分の送金明細({{ fmtNum(cancelTarget?.rowCount) }}行)を削除します。この操作は元に戻せません。</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.dropzone {
  border: 2px dashed var(--color-gray-300); border-radius: 8px; padding: 48px 24px;
  text-align: center; cursor: pointer; transition: all 0.15s;
}
.dropzone:hover, .dropzone-active { border-color: var(--color-primary); background: var(--color-primary-light); }
table { min-width: 0; }
td { overflow-wrap: anywhere; }
.sub-h { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
.plain-list { list-style: none; padding: 0; margin: 0; font-size: 14px; line-height: 1.8; }
</style>
