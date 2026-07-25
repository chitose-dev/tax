// csv-parser の単体テスト。
// 実行方法: frontend/ で `npm run test:csv`
import assert from 'node:assert/strict'
import Papa from 'papaparse'
import * as XLSX from 'xlsx'
import { buildCsvFile, parseExcel } from '../src/utils/csv-parser.js'

// parseExcel はブラウザの FileReader 前提のため node 用に最小シムを入れる
class FileReaderShim {
  readAsArrayBuffer(file) {
    file.arrayBuffer().then(
      (buf) => this.onload({ target: { result: buf } }),
      (err) => this.onerror(err),
    )
  }
}
globalThis.FileReader = FileReaderShim

const headers = ['施設名', 'カンマ', '読点', '引用符', '改行']
const rows = [
  [
    'F【4室】熊本城、繁華街近く',
    '熊本,中央',
    '熊本城、繁華街',
    '"ダブル"ベッド',
    '1行目\n2行目',
  ],
  ['施設A', '通常値', '', '引用符なし', '1行のみ'],
]
const fileName = '宿泊データ.xlsx'

const csvFile = buildCsvFile(headers, rows, fileName)
assert.equal(csvFile.name, fileName)
assert.equal(csvFile.type, 'text/csv')

const csvText = await csvFile.text()
const parsed = Papa.parse(csvText, { header: false, dynamicTyping: false })
assert.deepEqual(parsed.data[0], headers)
assert.deepEqual(parsed.data.slice(1), rows)

// parseExcel: 日付セルはISO化・数値/真偽値/数値ヘッダーは文字列化・空セルは空文字
{
  const aoa = [
    ['リスティング', '開始日', '宿泊日数', 123],
    ['F【4室】熊本城、繁華街近く、F1【201】', new Date(2026, 3, 13), 79, ''],
    ['施設B', new Date(2026, 6, 1), 2, true],
  ]
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true })
  const buf = XLSX.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } }, { type: 'buffer', bookType: 'xlsx' })
  const xlsxFile = new File([buf], 'テスト.xlsx')
  const parsed = await parseExcel(xlsxFile)
  assert.deepEqual(parsed.headers, ['リスティング', '開始日', '宿泊日数', '123'])
  assert.equal(parsed.rows[0][0], 'F【4室】熊本城、繁華街近く、F1【201】')
  assert.equal(parsed.rows[0][1], '2026-04-13')
  assert.equal(parsed.rows[0][2], '79')
  assert.equal(parsed.rows[0][3], '')
  assert.equal(parsed.rows[1][1], '2026-07-01')
  assert.equal(parsed.rows[1][3], 'true')
  for (const row of parsed.rows) {
    for (const cell of row) assert.equal(typeof cell, 'string')
  }
}

// parseExcel: 数式エラーセル(#REF!等)を含むファイルは取込拒否
{
  const ws = XLSX.utils.aoa_to_sheet([
    ['リスティング', '宿泊日数'],
    ['施設A', 2],
  ])
  ws['B2'] = { t: 'e', v: 0x17, w: '#REF!' }
  const buf = XLSX.write({ SheetNames: ['Sheet1'], Sheets: { Sheet1: ws } }, { type: 'buffer', bookType: 'xlsx' })
  const xlsxFile = new File([buf], 'エラー.xlsx')
  await assert.rejects(parseExcel(xlsxFile), /数式エラーのセルが含まれています: B2/)
}

console.log(`ALL TESTS PASSED (${rows.length} rows round-tripped + parseExcel string/date coercion)`)
