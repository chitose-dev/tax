// 送金明細画面の表示まわりの純粋関数の単体テスト。
// 実行方法: frontend/ で `npm run test:payout-ui`
import assert from 'node:assert/strict'
import {
  monthRangeLabel, batchPeriodLabel, buildPeriodRows, buildExpected, pickDefaultPeriod,
  isResolutionItem, stateBadgeLabel, clearPersonsFields, errorLineLabel, grandRecordsLabel, missingImportMonths, nextMonthToImport,
} from '../src/utils/payout-ui.js'
import { getQuarterMonths } from '../src/utils/quarter.js'

// ---- F6: 四半期は月の範囲で出す ----
assert.equal(monthRangeLabel(['2026-06', '2026-07', '2026-08']), '2026年6月〜8月')
assert.equal(monthRangeLabel(getQuarterMonths('2026-Q3', 12)), '2026年6月〜8月')   // quarterStartMonth=12
assert.equal(monthRangeLabel(getQuarterMonths('2026-Q3', 1)), '2026年7月〜9月')
assert.equal(monthRangeLabel(['2025-12', '2026-01', '2026-02']), '2025年12月〜2026年2月')  // 年またぎ
assert.equal(monthRangeLabel(['2026-09']), '2026年9月')
assert.equal(monthRangeLabel([]), '')
assert.ok(!monthRangeLabel(['2026-07', '2026-09']).includes('Q'))

{
  const q = { periodType: 'quarterly', periodKey: '2026-Q3', items: [
    { facilityId: 'a', stayMonth: '2026-08' }, { facilityId: 'a', stayMonth: '2026-06' },
    { facilityId: 'b', stayMonth: '2026-07' }] }
  assert.equal(batchPeriodLabel(q), '3か月 2026年6月〜8月')
  assert.equal(batchPeriodLabel({ ...q, items: [] }, ['2026-06', '2026-08']), '3か月 2026年6月〜8月')
  assert.equal(batchPeriodLabel({ ...q, items: [] }), '3か月 2026-Q3')   // 月が全く分からないときだけキーのまま
  assert.equal(batchPeriodLabel({ periodType: 'monthly', periodKey: '2026-09', items: [] }), '1か月 2026年9月')
}

// ---- F1: 表示した配列から expected を作る(表示に無い組み合わせは 0 人泊で補う) ----
{
  const months = [
    { facilityId: 'a', stayMonth: '2026-09', current: { personNights: 4, taxAmount: 800 }, confirmed: null },
    { facilityId: 'a', stayMonth: '202608', current: { personNights: 0, taxAmount: 0 }, confirmed: null },
  ]
  const rows = buildPeriodRows({
    months, facilityIds: ['a', 'b'], periodMonthsFor: () => ['2026-07', '2026-08', '2026-09'],
  })
  assert.equal(rows.length, 6)
  const exp = buildExpected(rows)
  assert.equal(exp.length, 6)
  assert.deepEqual(exp.find(x => x.facilityId === 'a' && x.stayMonth === '2026-09'), { facilityId: 'a', stayMonth: '2026-09', personNights: 4 })
  assert.deepEqual(exp.find(x => x.facilityId === 'b' && x.stayMonth === '2026-07'), { facilityId: 'b', stayMonth: '2026-07', personNights: 0 })
  assert.deepEqual(Object.keys(exp[0]).sort(), ['facilityId', 'personNights', 'stayMonth'])
  // 施設ごとに期間の月が違っても、その施設の月だけになる
  const rows2 = buildPeriodRows({ months: [], facilityIds: ['a', 'b'], periodMonthsFor: (f) => (f === 'a' ? ['2026-07'] : ['2026-08']) })
  assert.deepEqual(buildExpected(rows2).map(x => x.facilityId + x.stayMonth), ['a2026-07', 'b2026-08'])
}

// ---- F6: 既定の期間 = 確定できる最新の期間 ----
{
  const opts = [ // 新しい順
    { value: '2026-Q4', months: ['2026-10', '2026-11', '2026-12'] },
    { value: '2026-Q3', months: ['2026-07', '2026-08', '2026-09'] },
    { value: '2026-Q2', months: ['2026-04', '2026-05', '2026-06'] },
  ]
  // 11月まで取込済み: Q4 は最終月が未取込 → Q3
  assert.equal(pickDefaultPeriod(opts, '2026-11', new Set()), '2026-Q3')
  // Q3 だけ確定済み → 未確定で最終月が取込済みの最新は Q2
  assert.equal(pickDefaultPeriod(opts, '2026-11', new Set(['2026-07', '2026-08', '2026-09'])), '2026-Q2')
  // 確定できる期間が無い → 最新の期間
  assert.equal(pickDefaultPeriod(opts, '2026-11', new Set(['2026-04', '2026-07'])), '2026-Q4')
  // 12月まで取込済み・Q4 は未確定 → Q4
  assert.equal(pickDefaultPeriod(opts, '2026-12', new Set()), '2026-Q4')
  // Q4 の一部の月だけ確定済み → Q4 は選ばない(Q3 へ)
  assert.equal(pickDefaultPeriod(opts, '2026-12', new Set(['2026-10'])), '2026-Q3')
  assert.equal(pickDefaultPeriod([], '2026-12', new Set()), '')
  const monthly = [{ value: '2026-10', months: ['2026-10'] }, { value: '2026-09', months: ['2026-09'] }]
  assert.equal(pickDefaultPeriod(monthly, '2026-10', new Set(['2026-10'])), '2026-09')
}

// ---- F3: 解決の受取金の絞り込み ----
{
  assert.equal(isResolutionItem({ state: 'recoveryCandidate' }), true)
  assert.equal(isResolutionItem({ state: 'resolutionOnly' }), true)
  assert.equal(isResolutionItem({ state: 'counted', hasResolutionRows: true, override: { inRecovery: true } }), true)
  assert.equal(isResolutionItem({ state: 'excluded', hasResolutionRows: true, override: { inRecovery: true } }), true)
  assert.equal(isResolutionItem({ state: 'counted', hasResolutionRows: true, override: { inRecovery: false } }), false)
  assert.equal(isResolutionItem({ state: 'counted', hasResolutionRows: false, override: {} }), false)
  assert.equal(isResolutionItem({ state: 'excluded' }), false)
  assert.equal(stateBadgeLabel({ state: 'recoveryCandidate' }, '回収候補'), '回収候補')
  assert.equal(stateBadgeLabel({ state: 'resolutionOnly' }, '解決の受取金のみ'), '解決の受取金のみ')
  assert.equal(stateBadgeLabel({ state: 'counted', hasResolutionRows: true, override: { inRecovery: true } }, '集計対象'), '回収リスト')
  assert.equal(stateBadgeLabel({ state: 'counted', hasResolutionRows: false, override: {} }, '集計対象'), '集計対象')
}

// ---- F5: 手入力の取消はメモも空にして送る ----
assert.deepEqual(clearPersonsFields(), { persons: null, memo: '' })

// ---- F4: 行番号 0 は「-」 ----
assert.equal(errorLineLabel(0), '-')
assert.equal(errorLineLabel(null), '-')
assert.equal(errorLineLabel(undefined), '-')
assert.equal(errorLineLabel(12), '12')

// ---- F9: 集計画面の合計の件数 ----
assert.equal(grandRecordsLabel([{ fromPayout: true, totalRecords: 0 }, { fromPayout: true, totalRecords: 0 }]), '-')
assert.equal(grandRecordsLabel([{ fromPayout: false, totalRecords: 3 }, { fromPayout: false, totalRecords: 4 }]), '7')
assert.equal(grandRecordsLabel([{ fromPayout: true, totalRecords: 0 }, { fromPayout: false, totalRecords: 5 }]), '5')
assert.equal(grandRecordsLabel([{ fromPayout: false, totalRecords: 0 }]), '0')
assert.equal(grandRecordsLabel([]), '0')

// ---- 期間内の未取込の月 ----
{
  const q3 = ['2026-07', '2026-08', '2026-09']
  assert.deepEqual(missingImportMonths({ importMonths: ['2026-09'], periodMonths: q3, taxStartYm: '2026-07' }), ['2026-07', '2026-08'])
  assert.deepEqual(missingImportMonths({ importMonths: q3, periodMonths: q3, taxStartYm: '2026-07' }), [])
  // 課税開始月より前の月は不要
  assert.deepEqual(missingImportMonths({ importMonths: ['2026-08', '2026-09'], periodMonths: q3, taxStartYm: '2026-08' }), [])
  // 最初の取込月より前から始まる期間でも、期間の月は必要。取込の途中の欠けも拾う
  assert.deepEqual(missingImportMonths({ importMonths: ['2026-08', '2026-10'], periodMonths: ['2026-10'], taxStartYm: '2026-07' }), ['2026-09'])
  assert.deepEqual(missingImportMonths({ importMonths: [], periodMonths: q3, taxStartYm: '2026-07' }), [])
}

// ---- 翌月分(月末日チェックインの入金が載る月)の取込の案内 ----
{
  assert.equal(nextMonthToImport({ importMonths: ['2026-07', '2026-08', '2026-09'], lastMonth: '2026-09' }), '2026-10')
  assert.equal(nextMonthToImport({ importMonths: ['2026-09', '2026-10'], lastMonth: '2026-09' }), '')
  assert.equal(nextMonthToImport({ importMonths: ['2026-12'], lastMonth: '2026-12' }), '2027-01')
  assert.equal(nextMonthToImport({ importMonths: [], lastMonth: '' }), '')
}

console.log('payout-ui: all tests passed')
