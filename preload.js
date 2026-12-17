/*
 * preload.js — Puente seguro entre el renderer y el proceso principal.
 * Expone window.api (calendario) y window.alertApi (ventana trascendental).
 * Nunca pasa secretos ni tokens al renderer: las vistas de conexión solo dicen si están cargados.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getData: () => ipcRenderer.invoke('data:get'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  saveTask: (task) => ipcRenderer.invoke('task:save', task),
  deleteTask: (id) => ipcRenderer.invoke('task:delete', id),
  saveTemplate: (tpl) => ipcRenderer.invoke('template:save', tpl),
  deleteTemplate: (id) => ipcRenderer.invoke('template:delete', id),
  testNotify: (task) => ipcRenderer.invoke('notify:test', task),
  onDataChanged: (cb) => ipcRenderer.on('data:changed', () => cb()),
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  publishNow: (task) => ipcRenderer.invoke('content:publishNow', task),

  // Conexiones (platform = 'facebook' | 'instagram' | 'threads' | 'youtube' | 'tiktok' | 'hosting')
  getConnection: (platform) => ipcRenderer.invoke('conn:get', platform),
  saveConnection: (platform, data) => ipcRenderer.invoke('conn:save', platform, data),
  connect: (platform) => ipcRenderer.invoke('conn:connect', platform),
  pasteToken: (platform, token) => ipcRenderer.invoke('conn:pasteToken', platform, token),
  disconnect: (platform) => ipcRenderer.invoke('conn:disconnect', platform),

  // Pasar las conexiones a otra PC (archivo cifrado con contraseña)
  exportConnections: (passphrase) => ipcRenderer.invoke('conn:export', passphrase),
  importConnections: (passphrase) => ipcRenderer.invoke('conn:import', passphrase),

  // Estado de las conexiones
  getStatus: () => ipcRenderer.invoke('status:get'),
  refreshStatus: () => ipcRenderer.invoke('status:refresh'),
  onStatusChanged: (cb) => ipcRenderer.on('status:changed', (_e, payload) => cb(payload)),
  onOpenConnections: (cb) => ipcRenderer.on('ui:openConnections', () => cb()),

  // TikTok: datos del creador (obligatorios antes de publicar)
  tiktokCreatorInfo: () => ipcRenderer.invoke('tiktok:creatorInfo'),

  // Publicidad (Meta/Instagram Ads) — Fase 1: lectura de rendimiento
  adsStatus: () => ipcRenderer.invoke('ads:status'),
  adsListAccounts: (token) => ipcRenderer.invoke('ads:listAccounts', token),
  adsConnect: (payload) => ipcRenderer.invoke('ads:connect', payload),
  adsDisconnect: (payload) => ipcRenderer.invoke('ads:disconnect', payload),
  adsOverview: () => ipcRenderer.invoke('ads:getOverview'),
  adsRefresh: () => ipcRenderer.invoke('ads:refresh'),
  adsSetStatus: (payload) => ipcRenderer.invoke('ads:setStatus', payload),
  adsSetAlias: (payload) => ipcRenderer.invoke('ads:setAlias', payload),
  adsSetObjectives: (payload) => ipcRenderer.invoke('ads:setObjectives', payload),
  adsAddSchedule: (payload) => ipcRenderer.invoke('ads:addSchedule', payload),
  adsDeleteSchedule: (payload) => ipcRenderer.invoke('ads:deleteSchedule', payload),
  adsGetConsultas: () => ipcRenderer.invoke('ads:getConsultas'),
  adsGetReport: (payload) => ipcRenderer.invoke('ads:getReport', payload),

  // Google Ads (REST v26; OAuth reutiliza el cliente de YouTube)
  gadsStatus: () => ipcRenderer.invoke('gads:status'),
  gadsConnect: (payload) => ipcRenderer.invoke('gads:connect', payload),
  gadsDisconnect: () => ipcRenderer.invoke('gads:disconnect'),
  gadsOverview: () => ipcRenderer.invoke('gads:getOverview'),
  gadsSetStatus: (payload) => ipcRenderer.invoke('gads:setStatus', payload),
  adsListPosts: (payload) => ipcRenderer.invoke('ads:listPosts', payload),
  adsCreateBoost: (payload) => ipcRenderer.invoke('ads:createBoost', payload),
  onAdsChanged: (cb) => ipcRenderer.on('ads:changed', () => cb()),
  onOpenAds: (cb) => ipcRenderer.on('ui:openAds', () => cb()),

  // Historial / Comparativa (hoja de cálculo en userData; sólo métricas)
  histStatus: () => ipcRenderer.invoke('hist:status'),
  histComparison: (payload) => ipcRenderer.invoke('hist:getComparison', payload),
  histUpdate: () => ipcRenderer.invoke('hist:update'),
  histRebuild: (payload) => ipcRenderer.invoke('hist:rebuild', payload),
  histOpen: () => ipcRenderer.invoke('hist:open'),

  // Reportes de campañas (datos locales importados del Excel + en vivo)
  repStatus: () => ipcRenderer.invoke('rep:status'),
  repGetReport: (payload) => ipcRenderer.invoke('rep:getReport', payload),

  // App
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  checkUpdates: () => ipcRenderer.invoke('app:checkUpdates'),
});

contextBridge.exposeInMainWorld('alertApi', {
  onData: (cb) => ipcRenderer.on('alert:data', (_e, payload) => cb(payload)),
  action: (payload) => ipcRenderer.send('alert:action', payload),
});
