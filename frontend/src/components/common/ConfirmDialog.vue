<script setup>
// 破壊的な操作の前に挟む確認ダイアログ。
defineProps({
  title: { type: String, required: true },
  okLabel: { type: String, default: '実行する' },
  cancelLabel: { type: String, default: 'キャンセル' },
  danger: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['ok', 'cancel'])
</script>

<template>
  <div class="modal-overlay" data-testid="confirm-dialog" role="dialog" aria-modal="true" @keydown.esc="emit('cancel')">
    <div class="modal">
      <h3 data-testid="confirm-dialog-title">{{ title }}</h3>
      <div class="confirm-body"><slot /></div>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" data-testid="confirm-dialog-cancel" :disabled="busy" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button type="button" :class="danger ? 'btn-danger' : 'btn-primary'" data-testid="confirm-dialog-ok" :disabled="busy" @click="emit('ok')">{{ busy ? '処理中...' : okLabel }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.confirm-body { font-size: 14px; line-height: 1.7; color: var(--color-gray-700); }
</style>
