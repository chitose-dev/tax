/**
 * 月計表PDF生成
 * A4縦1枚に横3列で最大3ヶ月分の宿泊数（課税対象/対象外/外国大使等）を表示
 */
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
// フォントはdynamic importでPDF生成時のみ読み込む（バンドルサイズ削減）

/**
 * 西暦年を和暦に変換
 */
function toWareki(year, month) {
  if (year > 2019 || (year === 2019 && month >= 5)) {
    return `令和${year - 2018}年${month}月分`
  }
  if (year > 1989 || (year === 1989 && month >= 1)) {
    return `平成${year - 1988}年${month}月分`
  }
  return `${year}年${month}月分`
}

/**
 * 宿泊レコードを日別の課税対象/対象外宿泊数に展開
 */
function expandRecordsToDailyTotals(records, year, month) {
  const daysInMonth = new Date(year, month, 0).getDate()
  const taxable = {}
  const nonTaxable = {}
  for (let d = 1; d <= daysInMonth; d++) {
    taxable[d] = 0
    nonTaxable[d] = 0
  }

  for (const rec of records) {
    const co = new Date(rec.checkOutDate)
    const nights = Number(rec.nights) || 1
    const taxablePersons = (Number(rec.adults) || 0) + (Number(rec.children) || 0)
    const nonTaxablePersons = Number(rec.infants) || 0

    // CO月一括計上: CO前日（最終泊）に全泊数をまとめて計上
    const lastNight = new Date(co)
    lastNight.setDate(lastNight.getDate() - 1)

    const cy = lastNight.getFullYear()
    const cm = lastNight.getMonth() + 1
    const cd = lastNight.getDate()

    if (cy === year && cm === month && taxable[cd] !== undefined) {
      taxable[cd] += taxablePersons * nights
      nonTaxable[cd] += nonTaxablePersons * nights
    }
  }

  const totalTaxable = Object.values(taxable).reduce((s, v) => s + v, 0)
  const totalNonTaxable = Object.values(nonTaxable).reduce((s, v) => s + v, 0)
  return { taxable, nonTaxable, totalTaxable, totalNonTaxable, daysInMonth }
}

/**
 * jsPDFに日本語フォントを登録
 */
async function registerJapaneseFont(doc) {
  const { NotoSansJPBase64 } = await import('@/assets/fonts/NotoSansJP.js')
  doc.addFileToVFS('NotoSansJP-Regular.ttf', NotoSansJPBase64)
  doc.addFont('NotoSansJP-Regular.ttf', 'NotoSansJP', 'normal')
  doc.setFont('NotoSansJP')
}

/**
 * 月計表PDFを生成してダウンロード
 */
export async function generateMonthlyReportPDF({
  facilityName, facilityCode, clientCode, clientName, months,
  // 多自治体対応（任意。未指定なら従来通り clientCode/200円）
  taxpayerCode, taxRatePerPersonNight,
}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })

  await registerJapaneseFont(doc)

  const pageWidth = 210
  const marginLeft = 8
  const marginRight = 8
  const marginTop = 15
  const contentWidth = pageWidth - marginLeft - marginRight

  // 1ヶ月あたり4列（日付, 課税対象, 課税対象外, うち外国大使等）× 3ヶ月 = 12列
  const colsPerMonth = 4
  const totalCols = colsPerMonth * 3
  const monthWidth = contentWidth / 3
  const dayColWidth = 10
  const dataColWidth = (monthWidth - dayColWidth) / 3

  // タイトル
  doc.setFontSize(14)
  doc.setTextColor(0, 0, 0)
  doc.text('宿 泊 税 計 表', pageWidth / 2, marginTop, { align: 'center' })

  // 施設情報テーブル（公式月計表形式）
  const infoTableY = marginTop + 4
  autoTable(doc, {
    startY: infoTableY,
    margin: { left: marginLeft, right: marginRight },
    head: [['宿泊施設名称', '施設番号 - 施設連番', '義務者番号', '特別徴収義務者']],
    body: [[facilityName || '', facilityCode || '', taxpayerCode || clientCode || '', clientName || '']],
    theme: 'grid',
    styles: {
      fontSize: 7,
      cellPadding: 1.5,
      halign: 'center',
      lineColor: [0, 0, 0],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      minCellHeight: 5,
    },
    bodyStyles: {
      minCellHeight: 6,
    },
    willDrawCell() {
      doc.setFont('NotoSansJP', 'normal')
    },
  })

  const infoTableEndY = doc.lastAutoTable.finalY

  // 3列分のデータを準備
  const columnData = []
  for (let i = 0; i < 3; i++) {
    if (i < months.length) {
      const m = months[i]
      const { taxable, nonTaxable, totalTaxable, totalNonTaxable, daysInMonth } =
        expandRecordsToDailyTotals(m.records, m.year, m.month)
      columnData.push({
        header: toWareki(m.year, m.month),
        taxable,
        nonTaxable,
        totalTaxable,
        totalNonTaxable,
        daysInMonth,
      })
    } else {
      columnData.push({
        header: '',
        taxable: {},
        nonTaxable: {},
        totalTaxable: null,
        totalNonTaxable: null,
        daysInMonth: 0,
      })
    }
  }

  // ヘッダー3段: 月名 / 「宿泊数（泊）」 / 個別列名
  const monthHeader = []
  const subHead1 = []
  const subHead2 = []
  for (let i = 0; i < 3; i++) {
    monthHeader.push({
      content: columnData[i].header || '',
      colSpan: 4,
      styles: { halign: 'center', fillColor: [180, 180, 180], textColor: [0, 0, 0], fontStyle: 'bold' }
    })
    subHead1.push('日付', '宿 泊 数（泊）', '', '')
    subHead2.push('', '課税対象（A）', '課税対象外（B）', { content: 'うち外国\n大使等\n課税免除', styles: { fontSize: 5.5 } })
  }

  // テーブルボディ構築（31行）
  const body = []
  for (let day = 1; day <= 31; day++) {
    const row = []
    for (let col = 0; col < 3; col++) {
      const cd = columnData[col]
      if (day <= cd.daysInMonth) {
        row.push(String(day))
        row.push(cd.taxable[day] || '0')
        row.push(cd.nonTaxable[day] || '0')
        row.push('0')  // 外国大使等課税免除（データなし）
      } else {
        row.push('', '', '', '')
      }
    }
    body.push(row)
  }

  // 合計行
  const totalRow = []
  for (let col = 0; col < 3; col++) {
    const cd = columnData[col]
    totalRow.push('合 計')
    totalRow.push(typeof cd.totalTaxable === 'number' ? String(cd.totalTaxable) : '')
    totalRow.push(typeof cd.totalNonTaxable === 'number' ? String(cd.totalNonTaxable) : '')
    totalRow.push(typeof cd.totalTaxable === 'number' ? '0' : '')  // 外国大使等（データなしだが有効月なら0）
  }
  body.push(totalRow)

  // 総宿泊数行
  const grandTotalRow = []
  for (let col = 0; col < 3; col++) {
    const cd = columnData[col]
    grandTotalRow.push('総宿泊数')
    if (cd.totalTaxable !== null) {
      const grand = cd.totalTaxable + cd.totalNonTaxable
      grandTotalRow.push({ content: String(grand), colSpan: 3, styles: { halign: 'center' } })
    } else {
      grandTotalRow.push({ content: '', colSpan: 3 })
    }
  }
  body.push(grandTotalRow)

  // 合計税額行（税理士提出用：1人1泊あたりの税率は施設マスタの設定値、無ければ200円）
  const TAX_RATE = taxRatePerPersonNight ?? 200
  const taxAmountRow = []
  for (let col = 0; col < 3; col++) {
    const cd = columnData[col]
    taxAmountRow.push('合計税額')
    if (cd.totalTaxable !== null) {
      const tax = cd.totalTaxable * TAX_RATE
      taxAmountRow.push({ content: `¥${tax.toLocaleString()}`, colSpan: 3, styles: { halign: 'right' } })
    } else {
      taxAmountRow.push({ content: '', colSpan: 3 })
    }
  }
  body.push(taxAmountRow)

  // テーブル描画
  const tableStartY = infoTableEndY + 10

  // columnStyles: 各月の日付列=center, データ列=right
  const columnStyles = {}
  for (let i = 0; i < 3; i++) {
    const base = i * colsPerMonth
    columnStyles[base] = { cellWidth: dayColWidth, halign: 'center' }
    columnStyles[base + 1] = { cellWidth: dataColWidth, halign: 'right' }
    columnStyles[base + 2] = { cellWidth: dataColWidth, halign: 'right' }
    columnStyles[base + 3] = { cellWidth: dataColWidth, halign: 'right' }
  }

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: marginLeft, right: marginRight },
    head: [monthHeader, subHead1, subHead2],
    body,
    theme: 'grid',
    styles: {
      fontSize: 7,
      cellPadding: 1.2,
      halign: 'center',
      lineColor: [0, 0, 0],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [220, 220, 220],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      minCellHeight: 6,
    },
    willDrawCell() {
      doc.setFont('NotoSansJP', 'normal')
    },
    columnStyles,
    didParseCell(data) {
      // subHead1（head index 1）: 「宿泊数（泊）」セルを3列結合
      if (data.section === 'head' && data.row.index === 1) {
        const colIdx = data.column.index % colsPerMonth
        if (colIdx === 1) {
          data.cell.colSpan = 3
        } else if (colIdx === 0) {
          data.cell.rowSpan = 2
        }
      }

      const totalRowIdx = body.length - 3
      const grandTotalRowIdx = body.length - 2
      const taxAmountRowIdx = body.length - 1

      // 合計行スタイル
      if (data.section === 'body' && data.row.index === totalRowIdx) {
        data.cell.styles.fontStyle = 'bold'
        data.cell.styles.fillColor = [240, 240, 240]
      }
      // 総宿泊数行スタイル
      if (data.section === 'body' && data.row.index === grandTotalRowIdx) {
        data.cell.styles.fontStyle = 'bold'
        data.cell.styles.fillColor = [230, 230, 230]
      }
      // 合計税額行スタイル
      if (data.section === 'body' && data.row.index === taxAmountRowIdx) {
        data.cell.styles.fontStyle = 'bold'
        data.cell.styles.fillColor = [220, 220, 220]
      }
    },
  })

  // ファイル名（日本語）
  const firstMonth = months[0]
  const filename = months.length > 1
    ? `月計表_${firstMonth.year}_Q.pdf`
    : `月計表_${firstMonth.year}${String(firstMonth.month).padStart(2, '0')}.pdf`

  doc.save(filename)
}

// ---------------------------------------------------------------------------
// 送金明細(source === 'payout')の月計表
// 申告確定時に保存した payoutMonths のスナップショットから作る(宿泊レコードは読まない)。
// レイアウトは税計表の見本に準拠。数値ルール(設計書 7-4):
//   当月泊数 = 申告課税泊数 = 日別の合計 / 申告税額 = 申告課税泊数 x 税率 / 課税対象外・大使等・免除 = 0
// ---------------------------------------------------------------------------

export const PAYOUT_REPORT_NOTE =
  '当月泊数は、該当月の宿泊者数の合計です。申告課税泊数と申告税額は、該当月の宿泊者数をもとに計算しています。'

function warekiLabel(year, month) {
  return toWareki(year, month)
}

function checkPayoutMonths(months, taxRate) {
  if (!Array.isArray(months) || months.length < 1 || months.length > 3) {
    throw new Error('月計表の対象月は1〜3か月で指定してください')
  }
  if (typeof taxRate !== 'number' || !Number.isFinite(taxRate) || taxRate < 0) {
    throw new Error('税率が不正です')
  }
  return months.map((m) => {
    const mm = String(m.yearMonth || '').match(/^(\d{4})-?(\d{2})$/)
    if (!mm) throw new Error(`対象年月が不正です: ${m.yearMonth}`)
    const year = Number(mm[1])
    const month = Number(mm[2])
    const daily = m.daily
    if (!Array.isArray(daily) || daily.length !== 31 || !daily.every(v => Number.isInteger(v) && v >= 0)) {
      throw new Error(`${year}年${month}月の日別人泊が不正です`)
    }
    const daysInMonth = new Date(year, month, 0).getDate()
    for (let d = daysInMonth; d < 31; d++) {
      if (daily[d] !== 0) throw new Error(`${year}年${month}月に存在しない日(${d + 1}日)に人泊があります`)
    }
    const total = daily.reduce((s, v) => s + v, 0)
    // 保存済みの値と日別の合計が食い違うときは、誤った申告書を出さないよう止める
    if (m.personNights != null && Number(m.personNights) !== total) {
      throw new Error(`${year}年${month}月の人泊(${m.personNights})と日別の合計(${total})が一致しません`)
    }
    if (m.taxAmount != null && Number(m.taxAmount) !== total * taxRate) {
      throw new Error(`${year}年${month}月の税額(${m.taxAmount})が人泊x税率(${total * taxRate})と一致しません`)
    }
    return { year, month, daily, daysInMonth, total, code: `${year}${String(month).padStart(2, '0')}` }
  })
}

/**
 * 送金明細ベースの月計表PDF(jsPDFドキュメント)を作る。保存はしない。
 * @param {{facilityName:string, facilityCode:string, taxpayerCode:string, clientName:string, taxRate:number,
 *   months:{yearMonth:string, daily:number[], personNights?:number, taxAmount?:number}[]}} p
 */
export async function buildPayoutMonthlyReportDoc({
  facilityName, facilityCode, taxpayerCode, clientName, taxRate, months,
}) {
  const cols = checkPayoutMonths(months, taxRate)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  await registerJapaneseFont(doc)
  doc.setLineWidth(0.25)
  doc.setDrawColor(0, 0, 0)
  doc.setTextColor(0, 0, 0)

  const L = 8
  const W = 194
  const box = (x, y, w, h, text, { fill, align = 'center', size = 7, pad = 1.5 } = {}) => {
    if (fill) { doc.setFillColor(...fill); doc.rect(x, y, w, h, 'FD') } else { doc.rect(x, y, w, h) }
    if (text === '' || text == null) return
    doc.setFontSize(size)
    const lines = String(text).split('\n')
    const lh = size * 0.3528 * 1.15
    const y0 = y + h / 2 - (lh * (lines.length - 1)) / 2
    lines.forEach((ln, i) => {
      const tx = align === 'center' ? x + w / 2 : align === 'right' ? x + w - pad : x + pad
      doc.text(ln, tx, y0 + i * lh, { align, baseline: 'middle' })
    })
  }
  const GREY = [238, 238, 238]

  // 見出し
  doc.setFontSize(15)
  doc.text('宿 泊 税 計 表', 105, 13, { align: 'center', baseline: 'middle' })

  // 施設情報(2段)
  let y = 18
  const h1 = 5.5
  // 見出しは現行の月計表と同じ「施設番号 - 施設連番」。facilityCode は eLTAX の施設番号(例 200011-01)で、
  // 見本の「指定番号」(例 47)とは別の番号のため(改修仕様書 5-2: ヘッダー項目は現行の月計表に合わせてよい)
  box(L, y, 24, h1, '施設番号 - 施設連番', { fill: GREY, size: 6.5 })
  box(L + 24, y, 40, h1, facilityCode || '')
  box(L + 64, y, 24, h1, '施設名称', { fill: GREY })
  box(L + 88, y, W - 88, h1, facilityName || '')
  y += h1 + 3.5
  box(L, y, 24, h1, '義務者番号', { fill: GREY })
  box(L + 24, y, 40, h1, taxpayerCode || '')
  box(L + 64, y, 24, h1, '徴収義務者', { fill: GREY })
  box(L + 88, y, 56, h1, clientName || '', { size: 6.5 })
  box(L + 144, y, 26, h1, '税率(円/人泊)', { fill: GREY, size: 6.5 })
  box(L + 170, y, 24, h1, String(taxRate))
  y += h1 + 4.5

  // 3か月分の列
  const gap = 2
  const bw = (W - gap * 2) / 3
  const dayW = 9
  const cw = (bw - dayW) / 4
  const heads = ['課税\n対象', '課税\n対象外', 'うち外国\n大使等', '課税\n免除']
  const headH = 9
  const rowH = 6
  const yTitle = y + 4
  const yHead = y + 8

  for (let c = 0; c < 3; c++) {
    const x0 = L + c * (bw + gap)
    const col = cols[c]
    if (col) {
      doc.setFontSize(10)
      doc.text(warekiLabel(col.year, col.month), x0 + bw / 2, yTitle - 3.5, { align: 'center', baseline: 'middle' })
    }
    doc.setFontSize(6.5)
    doc.text('対象年月コード', x0, yTitle + 0.5, { baseline: 'middle' })
    if (col) doc.text(col.code, x0 + bw - 3, yTitle + 0.5, { align: 'right', baseline: 'middle' })

    box(x0, yHead, dayW, headH, '日\n付', { fill: GREY, size: 6.5 })
    heads.forEach((t, i) => box(x0 + dayW + cw * i, yHead, cw, headH, t, { fill: GREY, size: 6 }))

    for (let d = 1; d <= 31; d++) {
      const ry = yHead + headH + (d - 1) * rowH
      const inMonth = col && d <= col.daysInMonth
      box(x0, ry, dayW, rowH, inMonth ? String(d) : '', { size: 7 })
      for (let i = 0; i < 4; i++) {
        const v = !inMonth ? '' : i === 0 ? String(col.daily[d - 1]) : '0'
        box(x0 + dayW + cw * i, ry, cw, rowH, v, { align: 'right', size: 7 })
      }
    }

    // 当月泊数
    const ty = yHead + headH + 31 * rowH
    const th = 8.5
    box(x0, ty, dayW, th, '当月\n泊数', { size: 7, fill: GREY })
    const tot = col ? [String(col.total), '0', '0', '0'] : ['0', '0', '0', '0']
    tot.forEach((v, i) => box(x0 + dayW + cw * i, ty, cw, th, v, { align: 'right', size: 9 }))

    // 申告課税泊数 / 申告税額
    const sy = ty + th
    const sh = 5.5
    box(x0, sy, dayW + cw * 2, sh, '申告課税泊数', { size: 7, fill: GREY })
    box(x0 + dayW + cw * 2, sy, cw * 2, sh, col ? String(col.total) : '', { align: 'right', size: 8 })
    box(x0, sy + sh, dayW + cw * 2, sh, '申告税額', { size: 7, fill: GREY })
    box(x0 + dayW + cw * 2, sy + sh, cw * 2, sh, col ? `¥${(col.total * taxRate).toLocaleString('ja-JP')}` : '', { align: 'right', size: 8 })
  }

  // 注記(固定文言)
  const noteY = yHead + headH + 31 * rowH + 8.5 + 11 + 5
  doc.setFontSize(7.5)
  const noteLines = doc.splitTextToSize(PAYOUT_REPORT_NOTE, W)
  doc.text(noteLines, L, noteY, { baseline: 'top', lineHeightFactor: 1.5 })

  return doc
}

/**
 * 送金明細ベースの月計表PDFを生成してダウンロードする。
 */
export async function generatePayoutMonthlyReportPDF(params) {
  const doc = await buildPayoutMonthlyReportDoc(params)
  const first = params.months[0].yearMonth.replace('-', '')
  const suffix = params.months.length > 1 ? `${first}_Q` : first
  const name = String(params.facilityName || '').replace(/[\\/:*?"<>|]/g, '')
  doc.save(`月計表_${name ? name + '_' : ''}${suffix}.pdf`)
}
