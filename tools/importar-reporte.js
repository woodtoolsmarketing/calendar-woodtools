#!/usr/bin/env node
/*
 * tools/importar-reporte.js — Importa el Excel manual de rendimiento (WT y Shark) al store LOCAL de Reportes.
 * Usa SheetJS (devDependency, NO se empaqueta en la app) + el parser puro integrations/reportes.js.
 * Escribe userData/reportes-data.json (local, nunca al repo público).
 *
 * Uso:  node tools/importar-reporte.js "V:\\MARKETING\\Reportes campañas\\Reporte de rendimiento WT y Shark.xlsx"
 *   (opcional) segundo argumento = ruta de salida del store.
 */
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const reportes = require('../integrations/reportes');

function userDataDir() {
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || process.env.HOME || '.', 'AppData', 'Roaming');
  return path.join(appData, 'calendario-interactive');
}

// Ruta por defecto del Excel de rendimiento (se puede pasar otra por argumento).
const DEFAULT_XLSX = 'V:\\MARKETING\\Reportes campañas\\Reporte de rendimiento WT y Shark.xlsx';

function main() {
  const xlsxPath = process.argv[2] || DEFAULT_XLSX;
  if (!fs.existsSync(xlsxPath)) { console.error('No encuentro el Excel:\n  ' + xlsxPath + '\nPasá la ruta: node tools/importar-reporte.js "<ruta>.xlsx"'); process.exit(2); }
  const outPath = process.argv[3] || path.join(userDataDir(), 'reportes-data.json');

  const wb = XLSX.readFile(xlsxPath, { cellDates: false });
  function dataRows(sheet) {
    const ws = wb.Sheets[sheet];
    if (!ws) { console.warn(`(hoja "${sheet}" no encontrada)`); return []; }
    const all = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
    return all.slice(2); // saltar las 2 filas de encabezado
  }

  const campaigns = [], organic = [];
  for (const acc of ['WT', 'Shark']) {
    const out = reportes.parseSheetRows(dataRows(acc), acc);
    campaigns.push(...out.campaigns);
    organic.push(...out.organic);
  }

  const store = {
    source: path.basename(xlsxPath),
    importedAt: new Date().toISOString(),
    campaigns,
    organic,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmp = outPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 1), 'utf-8');
  fs.renameSync(tmp, outPath);

  // Resumen
  const wt = campaigns.filter((c) => c.account === 'WT').length;
  const sk = campaigns.filter((c) => c.account === 'Shark').length;
  console.log(`OK -> ${outPath}`);
  console.log(`  campañas: ${campaigns.length} (WT ${wt}, Shark ${sk}) | orgánicas: ${organic.length}`);
  for (const acc of ['WT', 'Shark']) {
    const mt = reportes.monthlyTotals(campaigns, { account: acc });
    const tot = mt.reduce((s, m) => s + m.spendARS, 0);
    console.log(`  ${acc}: ${mt.length} meses, ARS total $${tot.toLocaleString('es-AR', { maximumFractionDigits: 0 })}`);
  }
}

main();
