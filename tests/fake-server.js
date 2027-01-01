/* Runs the real apps-script/Code.gs against an in-memory spreadsheet, for tests only. */
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');

/* gemini(prompt, url, config) -> [status, answer: an object, or a string sent as it is], for the suggestions */
function createServer({gemini} = {}) {
  const sheets = {}, props = {ADMIN_USERNAME: 'boss', ADMIN_PASSWORD: 'secret', GEMINI_API_KEY: gemini ? 'test' : ''}, triggers = [];
  const makeSheet = () => {
    const d = [];
    const sh = {
      getLastRow: () => d.length, getLastColumn: () => Math.max(0, ...d.map(r => r.length)), setFrozenRows() {},
      getRange: (r, c, nr, nc) => ({
        getValues: () => Array.from({length: nr}, (_, i) => Array.from({length: nc}, (_, j) => (d[r - 1 + i] || [])[c - 1 + j] ?? '')),
        setNumberFormats() {},
        setValues: v => v.forEach((row, i) => { const t = d[r - 1 + i] = d[r - 1 + i] || []; row.forEach((x, j) => { t[c - 1 + j] = x; }); })
      }),
      getDataRange: () => sh.getRange(1, 1, d.length, sh.getLastColumn()),
      deleteRow: r => d.splice(r - 1, 1)
    };
    return sh;
  };
  const ctx = {
    console, Logger: {log() {}},
    UrlFetchApp: {fetch: (url, o) => {
      const sent = JSON.parse(o.payload), [code, answer] = gemini(sent.contents[0].parts[0].text, url, sent.generationConfig);
      const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
      return {getResponseCode: () => code, getContentText: () => JSON.stringify({candidates: [{content: {parts: [{text}]}}]})};
    }},
    ScriptApp: {getProjectTriggers: () => triggers, deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: f => { const b = {timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => triggers.push({getHandlerFunction: () => f})}; return b; }},
    Session: {getScriptTimeZone: () => 'UTC'},
    LockService: {getScriptLock: () => ({waitLock() {}, releaseLock() {}})},
    PropertiesService: {getScriptProperties: () => ({getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }})},
    SpreadsheetApp: {getActiveSpreadsheet: () => ({getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet())})},
    ContentService: {MimeType: {JSON: 1}, createTextOutput: t => ({setMimeType: () => t})},
    Utilities: {getUuid: () => crypto.randomUUID(), Charset: {UTF_8: 1}, DigestAlgorithm: {SHA_256: 1},
      computeDigest: (a, s) => [...crypto.createHash('sha256').update(s).digest()].map(b => (b > 127 ? b - 256 : b)),
      formatDate: d => new Date(d).toISOString().slice(0, 10)}
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
  vm.runInContext('setupSheets()', ctx);
  const call = body => JSON.parse(ctx.doPost({postData: {contents: JSON.stringify(body)}}));
  const must = body => { const r = call(body); if (!r.ok) throw new Error(r.error); return r.data; };
  return {call, must, triggers, run: code => vm.runInContext(code, ctx), sheet: n => sheets[n]};
}
module.exports = {createServer};
