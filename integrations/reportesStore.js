/*
 * integrations/reportesStore.js — Store LOCAL de Reportes (userData, nunca al repo público).
 * Guarda: campaigns/organic importados del Excel (manual) + live (métricas que la app archiva en vivo).
 * Escritura atómica (tmp+rename) con respaldo .bak, igual patrón que adsStore/historyStore.
 */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const dataFile = path.join(app.getPath('userData'), 'reportes-data.json');
const bakFile = path.join(app.getPath('userData'), 'reportes-data.bak.json');

function normalize(o) {
  o = o || {};
  return {
    source: o.source || null,
    importedAt: o.importedAt || null,
    campaigns: Array.isArray(o.campaigns) ? o.campaigns : [],
    organic: Array.isArray(o.organic) ? o.organic : [],
    live: Array.isArray(o.live) ? o.live : [],
    liveUpdatedAt: o.liveUpdatedAt || null,
  };
}

function read() {
  try { return normalize(JSON.parse(fs.readFileSync(dataFile, 'utf-8'))); }
  catch (_) {
    try { return normalize(JSON.parse(fs.readFileSync(bakFile, 'utf-8'))); } catch (__) { return normalize(null); }
  }
}

function write(data) {
  try {
    const safe = normalize(data);
    try { if (fs.existsSync(dataFile)) fs.copyFileSync(dataFile, bakFile); } catch (_) {}
    const tmp = dataFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(safe, null, 1), 'utf-8');
    fs.renameSync(tmp, dataFile);
    return true;
  } catch (e) {
    console.error('[reportesStore] Error guardando:', e);
    return false;
  }
}

/** Todas las campañas para agregar: importadas (Excel) + live (API). */
function allCampaigns() {
  const s = read();
  return s.campaigns.concat(s.live);
}

/** Clave de un registro live para upsert idempotente (cuenta+año+mes+canal+nombre). */
function liveKey(r) {
  return [r.account, r.year || '', r.monthNum, r.canal, (r.nombre || '').toLowerCase()].join('|');
}

/** Mergea registros live (reemplaza por clave) sin tocar lo importado del Excel. */
function upsertLive(records, nowIso) {
  const s = read();
  const map = new Map(s.live.map((r) => [liveKey(r), r]));
  for (const r of records || []) { if (r) map.set(liveKey(r), r); }
  s.live = [...map.values()];
  s.liveUpdatedAt = nowIso || s.liveUpdatedAt;
  write(s);
  return s.live.length;
}

module.exports = { read, write, allCampaigns, upsertLive, liveKey, dataFile, bakFile };
