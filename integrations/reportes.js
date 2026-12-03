/*
 * integrations/reportes.js — Lógica PURA de Reportes de campañas (sin electron/fs/red).
 * 1) Normalización del Excel manual (WT/Shark) a registros limpios (parseSheetRows).
 * 2) Agregación por mes / cuenta / canal.
 * 3) Comparación "mes elegido vs. el resto" (ese mes NO entra en el resto).
 *
 * Monedas separadas (ARS/USD, NO se mezclan). Resultados se agregan por tipo (mensajes/clicks/…).
 */

// ===================================================================
// Normalización (puertos del parser Python, validado contra el Excel real)
// ===================================================================
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CAP = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function norm(s) { return s == null ? '' : String(s).trim(); }
function monthNum(name) { const i = MESES.indexOf(norm(name).toLowerCase()); return i < 0 ? null : i + 1; }

/** '$31.544,23' | 'U$26,94' | '39928.89' | 'x' -> { amount:Number|null, currency:'ARS'|'USD'|null } */
function parseMoney(s) {
  const t = norm(s);
  if (t === '' || t.toLowerCase() === 'x') return { amount: null, currency: null };
  const currency = /u\$|usd/i.test(t) ? 'USD' : 'ARS';
  let t2 = t.replace(/[^\d.,-]/g, '');
  if (t2 === '' || t2 === '-' || t2 === '.' || t2 === ',') return { amount: null, currency: null };
  if (t2.includes(',') && t2.includes('.')) t2 = t2.replace(/\./g, '').replace(',', '.'); // es-AR: . miles, , decimal
  else if (t2.includes(',')) t2 = t2.replace(',', '.');
  else {
    const parts = t2.split('.');
    if (parts.length > 2) t2 = parts.join(''); // varios puntos = miles
    else if (parts.length === 2 && parts[1].length === 3) t2 = parts.join(''); // es-AR: 1 punto + exactamente 3 dígitos = miles ($6.610 -> 6610; decimales son 1-2 dígitos)
  }
  const n = Number(t2);
  return isFinite(n) ? { amount: Math.round(n * 100) / 100, currency } : { amount: null, currency: null };
}

/** Entero "suelto": saca todo lo no-dígito. 'x'/''/null -> null. */
function parseIntLoose(s) {
  const t = norm(s);
  if (t === '' || t.toLowerCase() === 'x') return null;
  const d = t.replace(/[^\d]/g, '');
  return d ? parseInt(d, 10) : null;
}

/** Número con decimales (maneja % y coma es-AR). '38.80%' -> 38.8, '16,5%' -> 16.5. 'x'/'' -> null. */
function parseFloatLoose(s) {
  const t = norm(s);
  if (t === '' || t.toLowerCase() === 'x') return null;
  let d = t.replace(/[^\d.,-]/g, '');
  if (d === '' || d === '-' || d === '.' || d === ',') return null;
  if (d.includes(',') && d.includes('.')) d = d.replace(/\./g, '').replace(',', '.');
  else if (d.includes(',')) d = d.replace(',', '.');
  const n = Number(d);
  return isFinite(n) ? n : null;
}

/** '69 mensajes' -> {raw, count:69, tipo:'mensajes'}; '6.610 clicks' -> {count:6610, tipo:'clicks'} */
function parseResult(s) {
  const t = norm(s);
  if (t === '' || t.toLowerCase() === 'x') return { raw: t || null, count: null, tipo: null };
  const m = t.match(/\d[\d.\s]*/);
  const count = m ? parseIntLoose(m[0]) : null;
  let tipo = t.replace(/[\d.,%\s]/g, ' ').trim().toLowerCase().replace(/\s+/g, ' ');
  if (tipo === 'clic' || tipo === 'click' || tipo === 'clics') tipo = 'clicks';
  if (tipo.startsWith('mensaje')) tipo = 'mensajes';
  return { raw: t, count, tipo: tipo || null };
}

/** '18-24: 1.42%\n25-34: 10.99%…' -> { '18-24':1.42, '25-34':10.99, … }
 *  Sólo acepta rangos etarios válidos (NN-NN / +65 / 65+); ignora números sueltos del texto desprolijo. */
function parseEdad(s) {
  const t = norm(s);
  const out = {};
  const re = /(\d{2}-\d{2}|\+65|65\+)\s*:?\s*([\d.,]+)\s*%?/g;
  let m;
  while ((m = re.exec(t))) {
    const pct = Number(m[2].replace(',', '.'));
    if (isFinite(pct)) { const b = m[1] === '65+' ? '+65' : m[1]; out[b] = pct; } // unifica 65+ y +65
  }
  return out;
}

/** 'Hombres: 97%  Mujeres: 3%' -> { hombres:97, mujeres:3 } */
function parseGenero(s) {
  const t = norm(s).toLowerCase();
  const h = t.match(/hombre[s]?\s*:?\s*([\d.,]+)/);
  const m = t.match(/mujer[es]*\s*:?\s*([\d.,]+)/);
  const out = {};
  if (h) out.hombres = Number(h[1].replace(',', '.'));
  if (m) out.mujeres = Number(m[1].replace(',', '.'));
  return out;
}

// Mapa de canales por hoja: [clave, label, { campo: idxColumna(0-based) }]
const CHANNELS = {
  WT: [
    ['whatsapp', 'WhatsApp (mensajes)', { gastado: 3, enviados: 4, entregados: 5, abiertos: 6, contestados: 7, contactados: 8 }],
    ['meta', 'Meta Ads', { gastado: 9, impresiones: 10, alcance: 11, objetivo: 12, resultado: 13, edad: 14, genero: 15 }],
    ['instagram', 'Instagram', { gastado: 16, impresiones: 17, alcance: 18, objetivo: 19, resultado: 20, edad: 21, genero: 22, ubicacion: 23 }],
    ['mercadolibre', 'Mercado Libre', { inversion: 24, ingresos: 25, ventas: 26, impresiones: 27, clics: 28 }],
  ],
  Shark: [
    ['meta', 'Meta', { gastado: 3, impresiones: 4, alcance: 5, objetivo: 6, resultado: 7, edad: 8, genero: 9 }],
    ['instagram', 'Instagram', { gastado: 10, impresiones: 11, alcance: 12, objetivo: 13, resultado: 14, edad: 15, genero: 16, ubicacion: 17 }],
  ],
};
const ORGANIC = {
  WT: [
    ['instagram', { seguidores: 29, interacc_seg: 30, alcance: 31, interacc_noseg: 32, vis_seg: 33, vis_noseg: 34, visitas_perfil: 35, toques_enlace: 36 }],
    ['facebook', { seguidores: 37, interacc_seg: 38, interacc_noseg: 39, alcance: 40, vis_seg: 41, vis_noseg: 42 }],
  ],
  Shark: [
    ['instagram', { seguidores: 18, interacc_seg: 19, alcance: 20, interacc_noseg: 21, vis_seg: 22, vis_noseg: 23, visitas_perfil: 24, toques_enlace: 25 }],
    ['facebook', { seguidores: 26, interacc_seg: 27, interacc_noseg: 28, alcance: 29, vis_seg: 30, vis_noseg: 31 }],
  ],
};
// Campos del bloque orgánico que son PORCENTAJES (no cuentas): se parsean como float para no mutilarlos.
const ORG_PCT = new Set(['interacc_seg', 'interacc_noseg', 'vis_seg', 'vis_noseg']);

function cell(row, idx) { return (row && idx < row.length) ? row[idx] : null; }

/**
 * rows = matriz de celdas (0-based) de una hoja, EMPEZANDO en la fila 3 de datos (sin los 2 headers).
 * account = 'WT' | 'Shark'. Devuelve { campaigns:[], organic:[] }.
 */
function parseSheetRows(rows, account) {
  const campaigns = [], organic = [];
  let mes = null, mesNum = null, anio = null;
  const chans = CHANNELS[account] || [];
  const orgs = ORGANIC[account] || [];
  for (const row of rows || []) {
    if (!row || row.every((c) => norm(c) === '')) continue;
    const mraw = norm(cell(row, 0));
    if (mraw) {
      const mn = monthNum(mraw);
      if (mn) { mes = MESES_CAP[mn - 1]; mesNum = mn; } else { mes = mraw; mesNum = null; }
    }
    const fecha = norm(cell(row, 1));
    const ym = fecha.match(/\b(20\d{2})\b/); if (ym) anio = Number(ym[1]); // forward-fill del año (sale del texto de fecha)
    const nombre = norm(cell(row, 2));
    if (mes == null && !nombre) continue;

    for (const [ckey, clabel, f] of chans) {
      const gidx = f.gastado != null ? f.gastado : f.inversion;
      const money = gidx != null ? parseMoney(cell(row, gidx)) : { amount: null, currency: null };
      const impres = f.impresiones != null ? parseIntLoose(cell(row, f.impresiones)) : null;
      let has = money.amount != null || impres != null;
      if (ckey === 'whatsapp') has = has || parseIntLoose(cell(row, f.enviados)) != null;
      if (!has) continue;
      const rec = {
        account, year: anio, mes, monthNum: mesNum, fecha, nombre, canal: ckey, canalLabel: clabel,
        spend: money.amount, currency: money.amount != null ? money.currency : null,
        impresiones: impres,
      };
      if (f.alcance != null) rec.alcance = parseIntLoose(cell(row, f.alcance));
      if (f.objetivo != null) rec.objetivo = norm(cell(row, f.objetivo)) || null;
      if (f.resultado != null) {
        const r = parseResult(cell(row, f.resultado));
        rec.resultadoRaw = r.raw; rec.resultadoCount = r.count; rec.resultadoTipo = r.tipo;
      }
      if (f.edad != null) rec.edad = norm(cell(row, f.edad)) || null;
      if (f.genero != null) rec.genero = norm(cell(row, f.genero)) || null;
      if (f.ubicacion != null) rec.ubicacion = norm(cell(row, f.ubicacion)) || null;
      if (ckey === 'whatsapp') {
        rec.enviados = parseIntLoose(cell(row, f.enviados));
        rec.entregados = parseIntLoose(cell(row, f.entregados));
        rec.abiertos = parseIntLoose(cell(row, f.abiertos));
        rec.contestados = parseIntLoose(cell(row, f.contestados));
        rec.contactados = parseIntLoose(cell(row, f.contactados));
      }
      if (ckey === 'mercadolibre') {
        rec.ingresos = parseMoney(cell(row, f.ingresos)).amount;
        rec.ventas = parseIntLoose(cell(row, f.ventas));
        rec.clics = parseIntLoose(cell(row, f.clics));
      }
      campaigns.push(rec);
    }
    for (const [plat, f] of orgs) {
      const vals = {};
      let any = false;
      for (const k of Object.keys(f)) { const v = ORG_PCT.has(k) ? parseFloatLoose(cell(row, f[k])) : parseIntLoose(cell(row, f[k])); vals[k] = v; if (v != null) any = true; }
      if (any) organic.push(Object.assign({ account, year: anio, mes, monthNum: mesNum, plataforma: plat }, vals));
    }
  }
  return { campaigns, organic };
}

// ===================================================================
// Agregación
// ===================================================================
function emptyAgg() {
  return { campaigns: 0, spendARS: 0, spendUSD: 0, impresiones: 0, alcance: 0, resultados: {} };
}
function addToAgg(agg, rec) {
  agg.campaigns += 1;
  if (rec.spend != null) { if (rec.currency === 'USD') agg.spendUSD += rec.spend; else agg.spendARS += rec.spend; }
  agg.impresiones += rec.impresiones || 0;
  agg.alcance += rec.alcance || 0; // OJO: alcance sumado entre campañas es aproximado (personas repetidas)
  if (rec.resultadoTipo && rec.resultadoCount != null) {
    agg.resultados[rec.resultadoTipo] = (agg.resultados[rec.resultadoTipo] || 0) + rec.resultadoCount;
  }
  return agg;
}
function matches(rec, filter) {
  filter = filter || {};
  if (filter.account && rec.account !== filter.account) return false;
  if (filter.canal && rec.canal !== filter.canal) return false;
  if (filter.monthNum != null && rec.monthNum !== filter.monthNum) return false;
  return true;
}
function aggregate(records, filter) {
  const agg = emptyAgg();
  for (const r of records || []) if (matches(r, filter)) addToAgg(agg, r);
  return agg;
}

/** Identificador de período (año+mes). Distingue ene-2026 de ene-2027. */
function periodKey(year, monthNum) { return `${year || ''}-${monthNum}`; }

/** Totales por PERÍODO (año, mes), ordenados cronológicamente. filter: {account?, canal?} */
function monthlyTotals(records, filter) {
  const byPer = new Map();
  for (const r of records || []) {
    if (!matches(r, filter)) continue;
    if (r.monthNum == null) continue;
    const key = periodKey(r.year, r.monthNum);
    if (!byPer.has(key)) byPer.set(key, { year: r.year || null, monthNum: r.monthNum, agg: emptyAgg() });
    addToAgg(byPer.get(key).agg, r);
  }
  return [...byPer.values()]
    .sort((a, b) => (a.year || 0) - (b.year || 0) || a.monthNum - b.monthNum)
    .map((p) => Object.assign({ key: periodKey(p.year, p.monthNum), year: p.year, monthNum: p.monthNum, mes: MESES_CAP[p.monthNum - 1] }, p.agg));
}

/** Totales por canal (para torta). filter: {account?, monthNum?} */
function channelTotals(records, filter) {
  const byCh = new Map();
  for (const r of records || []) {
    if (!matches(r, filter)) continue;
    if (!byCh.has(r.canal)) byCh.set(r.canal, Object.assign({ canal: r.canal, canalLabel: r.canalLabel }, emptyAgg()));
    addToAgg(byCh.get(r.canal), r);
  }
  return [...byCh.values()].sort((a, b) => b.spendARS - a.spendARS);
}

/** Totales por cuenta (WT vs Shark). filter: {monthNum?, canal?} */
function accountTotals(records, filter) {
  return ['WT', 'Shark'].map((acc) => Object.assign({ account: acc }, aggregate(records, Object.assign({}, filter, { account: acc }))));
}

// ===================================================================
// Comparación: mes elegido vs. el RESTO (ese mes excluido del resto)
// ===================================================================
const DELTA_METRICS = ['spendARS', 'spendUSD', 'impresiones', 'alcance'];
function pct(a, b) { if (a == null || b == null || b === 0) return null; return (a - b) / b * 100; }

/**
 * targetKey = período objetivo (clave de monthlyTotals, p.ej. '2026-3'). filter: {account?, canal?}.
 * "resto" = promedio por período de TODOS los demás períodos con datos (el objetivo NO entra).
 * Devuelve null si el período no existe en el filtro actual (evita comparaciones fabricadas 0/-100%).
 */
function compareMonthVsRest(records, targetKey, filter) {
  const months = monthlyTotals(records, filter); // períodos con datos (según filtro)
  const target = months.find((m) => m.key === String(targetKey));
  if (!target) return null;
  const rest = months.filter((m) => m.key !== String(targetKey));
  const restTotal = emptyAgg();
  for (const m of rest) {
    restTotal.campaigns += m.campaigns; restTotal.spendARS += m.spendARS; restTotal.spendUSD += m.spendUSD;
    restTotal.impresiones += m.impresiones; restTotal.alcance += m.alcance;
    for (const k of Object.keys(m.resultados)) restTotal.resultados[k] = (restTotal.resultados[k] || 0) + m.resultados[k];
  }
  const n = rest.length || 1;
  const restAvg = {
    months: rest.length, campaigns: restTotal.campaigns / n, spendARS: restTotal.spendARS / n, spendUSD: restTotal.spendUSD / n,
    impresiones: restTotal.impresiones / n, alcance: restTotal.alcance / n, resultados: {},
  };
  for (const k of Object.keys(restTotal.resultados)) restAvg.resultados[k] = restTotal.resultados[k] / n;
  const deltas = {};
  for (const k of DELTA_METRICS) deltas[k] = { target: target[k], restAvg: restAvg[k], pct: pct(target[k], restAvg[k]) };
  // resultados: delta por cada tipo presente
  deltas.resultados = {};
  const tipos = new Set([...Object.keys(target.resultados), ...Object.keys(restAvg.resultados)]);
  for (const t of tipos) deltas.resultados[t] = { target: target.resultados[t] || 0, restAvg: restAvg.resultados[t] || 0, pct: pct(target.resultados[t] || 0, restAvg.resultados[t] || 0) };
  return { target, restAvg, restTotal, restMonths: rest.map((m) => m.key), deltas };
}

/** 'Buenos Aires: 34.7%\nSanta Fe: 12%' -> { 'Buenos Aires':34.7, 'Santa Fe':12 } */
function parseUbicacion(s) {
  const t = norm(s);
  const out = {};
  if (!t) return out;
  const re = /([^:,\n]+?):\s*([\d.,]+)\s*%?/g;
  let m;
  while ((m = re.exec(t))) {
    let lugar = m[1].replace(/^[^A-Za-zÀ-ÿ]+/, '').trim();
    const v = Number(m[2].replace(',', '.'));
    if (lugar && lugar.length <= 40 && isFinite(v)) out[lugar] = (out[lugar] || 0) + v;
  }
  return out;
}

const EDAD_ORDER = ['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '+65', '65+'];
function edadIdx(b) { const i = EDAD_ORDER.indexOf(b); return i < 0 ? 99 : i; }

/**
 * Demografía PONDERADA POR IMPRESIONES (cada campaña pesa según cuánta gente la vio).
 * filter: {account?, canal?, monthNum?}. Devuelve { genero, edad[], ubicacion[], base }.
 */
function aggregateDemographics(records, filter) {
  const edad = {}, genero = { hombres: 0, mujeres: 0 }, ubic = {};
  let wEdad = 0, wGen = 0, wUbic = 0;
  for (const r of records || []) {
    if (!matches(r, filter)) continue;
    const w = r.impresiones || 0;
    if (w <= 0) continue;
    const e = parseEdad(r.edad);
    if (Object.keys(e).length) { for (const k of Object.keys(e)) edad[k] = (edad[k] || 0) + e[k] * w; wEdad += w; }
    const g = parseGenero(r.genero);
    if (g.hombres != null || g.mujeres != null) { genero.hombres += (g.hombres || 0) * w; genero.mujeres += (g.mujeres || 0) * w; wGen += w; }
    const u = parseUbicacion(r.ubicacion);
    if (Object.keys(u).length) { for (const k of Object.keys(u)) ubic[k] = (ubic[k] || 0) + u[k] * w; wUbic += w; }
  }
  const edadArr = Object.keys(edad)
    .map((bucket) => ({ bucket, pct: wEdad ? edad[bucket] / wEdad : 0 }))
    .sort((a, b) => edadIdx(a.bucket) - edadIdx(b.bucket));
  const ubicArr = Object.keys(ubic)
    .map((lugar) => ({ lugar, pct: wUbic ? ubic[lugar] / wUbic : 0 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 8);
  const generoOut = wGen ? { hombres: genero.hombres / wGen, mujeres: genero.mujeres / wGen } : null;
  return { genero: generoOut, edad: edadArr, ubicacion: ubicArr, base: { edad: wEdad, genero: wGen, ubicacion: wUbic } };
}

// ===================================================================
// Mercado Libre: inversión vs ingresos + ROAS, por período (solo WT tiene este canal)
// ===================================================================
function mercadolibreMonthly(records, filter) {
  const f = Object.assign({}, filter, { canal: 'mercadolibre' });
  const byPer = new Map();
  for (const r of records || []) {
    if (!matches(r, f)) continue;
    if (r.monthNum == null) continue;
    const key = periodKey(r.year, r.monthNum);
    if (!byPer.has(key)) byPer.set(key, { year: r.year || null, monthNum: r.monthNum, inversion: 0, ingresos: 0, ventas: 0, impresiones: 0, clics: 0, campaigns: 0 });
    const o = byPer.get(key);
    o.inversion += r.spend || 0; o.ingresos += r.ingresos || 0; o.ventas += r.ventas || 0;
    o.impresiones += r.impresiones || 0; o.clics += r.clics || 0; o.campaigns += 1;
  }
  return [...byPer.values()]
    .sort((a, b) => (a.year || 0) - (b.year || 0) || a.monthNum - b.monthNum)
    .map((o) => Object.assign(o, { key: periodKey(o.year, o.monthNum), mes: MESES_CAP[o.monthNum - 1], roas: o.inversion ? o.ingresos / o.inversion : null }));
}
function mercadolibreTotal(monthlyArr) {
  const t = (monthlyArr || []).reduce((a, m) => {
    a.inversion += m.inversion; a.ingresos += m.ingresos; a.ventas += m.ventas; a.impresiones += m.impresiones; a.clics += m.clics; a.campaigns += m.campaigns; return a;
  }, { inversion: 0, ingresos: 0, ventas: 0, impresiones: 0, clics: 0, campaigns: 0 });
  t.roas = t.inversion ? t.ingresos / t.inversion : null;
  return t;
}

// ===================================================================
// Embudo de WhatsApp: enviados -> entregados -> abiertos -> contestados -> contactados (solo WT; en U$D)
// ===================================================================
const WA_STEPS = ['enviados', 'entregados', 'abiertos', 'contestados', 'contactados'];
function whatsappFunnel(records, filter) {
  const f = Object.assign({}, filter, { canal: 'whatsapp' });
  const total = { enviados: 0, entregados: 0, abiertos: 0, contestados: 0, contactados: 0, spendUSD: 0, campaigns: 0 };
  const byPer = new Map();
  for (const r of records || []) {
    if (!matches(r, f)) continue;
    for (const k of WA_STEPS) total[k] += r[k] || 0;
    if (r.currency === 'USD' && r.spend != null) total.spendUSD += r.spend;
    total.campaigns += 1;
    if (r.monthNum != null) {
      const key = periodKey(r.year, r.monthNum);
      if (!byPer.has(key)) byPer.set(key, { year: r.year || null, monthNum: r.monthNum, enviados: 0, entregados: 0, abiertos: 0, contestados: 0, contactados: 0 });
      const o = byPer.get(key);
      for (const k of WA_STEPS) o[k] += r[k] || 0;
    }
  }
  const monthly = [...byPer.values()]
    .sort((a, b) => (a.year || 0) - (b.year || 0) || a.monthNum - b.monthNum)
    .map((o) => Object.assign(o, { key: periodKey(o.year, o.monthNum), mes: MESES_CAP[o.monthNum - 1] }));
  return { total, monthly };
}

// ===================================================================
// Redes orgánicas: crecimiento mensual por plataforma (IG / FB).
// Solo métricas de CUENTA confiables (seguidores, alcance, visitas, toques).
// El alcance orgánico siempre es de miles; un valor < 1000 es un % mal cargado en el Excel -> se ignora.
// ===================================================================
const ORG_COUNT = ['seguidores', 'alcance', 'visitas_perfil', 'toques_enlace'];
function organicMonthly(organicRecords, filter) {
  filter = filter || {};
  const plats = {};
  for (const r of organicRecords || []) {
    if (filter.account && r.account !== filter.account) continue;
    if (r.monthNum == null) continue;
    const plat = r.plataforma || '?';
    if (!plats[plat]) plats[plat] = new Map();
    const m = plats[plat];
    const key = periodKey(r.year, r.monthNum);
    if (!m.has(key)) m.set(key, { year: r.year || null, monthNum: r.monthNum, seguidores: 0, alcance: 0, visitas_perfil: 0, toques_enlace: 0 });
    const o = m.get(key);
    o.seguidores += r.seguidores || 0;
    if (r.alcance != null && r.alcance >= 1000) o.alcance += r.alcance; // guard anti-% mal cargado
    o.visitas_perfil += r.visitas_perfil || 0;
    o.toques_enlace += r.toques_enlace || 0;
  }
  const out = {};
  for (const plat of Object.keys(plats)) {
    const arr = [...plats[plat].values()]
      .sort((a, b) => (a.year || 0) - (b.year || 0) || a.monthNum - b.monthNum)
      .map((o) => Object.assign(o, { key: periodKey(o.year, o.monthNum), mes: MESES_CAP[o.monthNum - 1] }));
    const total = arr.reduce((a, m) => { for (const k of ORG_COUNT) a[k] += m[k]; return a; }, { seguidores: 0, alcance: 0, visitas_perfil: 0, toques_enlace: 0 });
    out[plat] = { monthly: arr, total };
  }
  return out;
}

module.exports = {
  // normalización
  norm, monthNum, parseMoney, parseIntLoose, parseFloatLoose, parseResult, parseEdad, parseGenero, parseUbicacion, parseSheetRows,
  MESES_CAP, CHANNELS, ORGANIC,
  // agregación / comparación
  emptyAgg, aggregate, matches, periodKey, monthlyTotals, channelTotals, accountTotals, compareMonthVsRest, aggregateDemographics, pct,
  // secciones nuevas (Mercado Libre / WhatsApp / orgánico)
  mercadolibreMonthly, mercadolibreTotal, whatsappFunnel, organicMonthly,
};
