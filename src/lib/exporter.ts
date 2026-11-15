// Exportação de relatórios em .csv (Excel/Google Planilhas, padrão brasileiro com ;) e .xlsx.

export interface ExportColumn<T> {
  label: string
  value: (row: T) => string | number | null | undefined
  money?: boolean
  width?: number
}

export function exportCSV<T>(fileName: string, columns: ExportColumn<T>[], rows: T[]) {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return ''
    const s = typeof v === 'number' ? v.toFixed(Number.isInteger(v) ? 0 : 2).replace('.', ',') : String(v)
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [columns.map((c) => esc(c.label)).join(';'), ...rows.map((r) => columns.map((c) => esc(c.value(r))).join(';'))]
  download(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), fileName.endsWith('.csv') ? fileName : fileName + '.csv')
}

export async function exportXLSX<T>(fileName: string, sheet: string, columns: ExportColumn<T>[], rows: T[]) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const header = columns.map((c) => ({ value: c.label, fontWeight: 'bold' as const }))
  const body = rows.map((r) => columns.map((c) => {
    const v = c.value(r)
    if (v === null || v === undefined || v === '') return null
    return typeof v === 'number' ? { value: v, type: Number, format: c.money ? '"R$" #,##0.00' : '0' } : { value: String(v), type: String }
  }))
  await writeXlsxFile([header, ...body] as any, {
    sheet: sheet.slice(0, 31),
    columns: columns.map((c) => ({ width: c.width ?? 18 })),
  }).toFile(fileName.endsWith('.xlsx') ? fileName : fileName + '.xlsx')
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
