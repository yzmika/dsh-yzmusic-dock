/**
 * dsh-yzmusic-dock — 宿主半边
 *
 * - /dsh-music-api?op=list            返回歌单（已导入的歌）
 * - /dsh-music-api?op=upload          接收原始歌曲字节（带 X-Filename），落盘到 uploads/
 * - /dsh-music-api?op=delete&id=...   删除已导入的歌曲
 * - /dsh-music/uploads/<id>.mp3       把导入的歌发给页面
 * - /dsh-music-api?op=ping            诊断：报告插件目录、uploads 是否可写、当前索引
 * 客户端 bundle 的加载还是靠 package.json 的 dsh.client 声明（immediately: true）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const UPLOAD_DIR = join(process.env.MUSIC_DOCK_UPLOAD_DIR || join(PLUGIN_DIR, 'uploads'))
const INDEX_FILE = join(UPLOAD_DIR, 'index.json')
const MAX_BYTES = 40 * 1024 * 1024

function ensureDir() {
  try { if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true }) } catch (e) {}
}

function readIndex() {
  try {
    const raw = JSON.parse(readFileSync(INDEX_FILE, 'utf8'))
    if (raw && Array.isArray(raw.songs)) return { songs: raw.songs.filter((s) => s && typeof s.id === 'string' && typeof s.file === 'string') }
  } catch (e) {
    if (e && e.code !== 'ENOENT') return { songs: [], error: 'index.json \u8BFB\u53D6\u5931\u8D25: ' + (e.message || e) }
  }
  return { songs: [] }
}

function writeIndex(songs) {
  ensureDir()
  writeFileSync(INDEX_FILE, JSON.stringify({ songs }, null, 2))
}

function sendJson(res, obj, status) {
  const body = JSON.stringify(obj)
  res.writeHead(status || 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function isSameOrigin(req) {
  const origin = req && req.headers && req.headers.origin
  if (!origin) return true
  try { return new URL(origin).host.toLowerCase() === String((req && req.headers && req.headers.host) || '').trim().toLowerCase() } catch (e) { return false }
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false
    const cleanup = () => {
      try { req.off && req.off('data', onData) } catch (e) {}
      try { req.off && req.off('end', onEnd) } catch (e) {}
      try { req.off && req.off('error', onError) } catch (e) {}
      try { req.off && req.off('aborted', onAborted) } catch (e) {}
      try { req.off && req.off('close', onClose) } catch (e) {}
    }
    const fail = (err, destroy) => {
      if (settled) return
      settled = true
      cleanup()
      if (destroy) { try { req.pause && req.pause() } catch (e) {}; try { req.destroy && req.destroy() } catch (e) {} }
      reject(err)
    }
    const onData = (chunk) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      total += buf.length
      if (total > maxBytes) { fail(new Error('\u6587\u4EF6\u592A\u5927'), true); return }
      chunks.push(buf)
    }
    const onEnd = () => { if (settled) return; settled = true; cleanup(); resolve(Buffer.concat(chunks)) }
    const onError = (err) => fail(err instanceof Error ? err : new Error(String(err)))
    const onAborted = () => fail(new Error('\u8BF7\u6C42\u88AB\u4E2D\u6B62'))
    const onClose = () => { if (!settled) fail(new Error('\u8FDE\u63A5\u5DF2\u5173\u95ED')) }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
    req.on('close', onClose)
  })
}

function cleanTitle(name) {
  let s = String(name || '').replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f]/g, '').trim()
  if (!s) s = '\u672A\u547D\u540D\u6B4C\u66F2'
  return s.slice(0, 80)
}

function fileFor(id) {
  return join(UPLOAD_DIR, id + '.mp3')
}

function isMp3Buffer(body) {
  if (!body || !body.length) return false
  const mk = Buffer.from([0x49, 0x44, 0x33])
  const head = body.length >= 3 && (body.slice(0, 3).equals(mk) || (body[0] === 0xFF && (body[1] & 0xE0) === 0xE0))
  const tail = body.slice(Math.max(0, body.length - 128))
  const id3v1 = tail.length >= 3 && tail.slice(0, 3).toString('latin1') === 'TAG'
  return head || id3v1
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)) } catch (e) { return m } })
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCodePoint(parseInt(d, 10)) } catch (e) { return m } })
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function fileNameFromHeaders(headers) {
  let fname = ''
  try { fname = decodeURIComponent(String(headers['x-filename'] || '')) } catch (e) { fname = String(headers['x-filename'] || '') }
  return fname
}

function saveUpload(body, fname) {
  if (!body.length) return { ok: false, status: 400, error: '\u6CA1\u6709\u6536\u5230\u97F3\u9891\u5185\u5BB9' }
  if (!isMp3Buffer(body) && !/\.mp3$/i.test(fname)) return { ok: false, status: 400, error: '\u4E0D\u662F MP3 \u6587\u4EF6' }
  ensureDir()
  const title = cleanTitle(fname)
  const id = 'u' + createHash('sha1').update(title + '|' + Date.now() + '|' + Math.random()).digest('hex').slice(0, 12)
  writeFileSync(fileFor(id), body)
  const songs = readIndex().songs
  songs.push({ id, title, artist: '\u5DF2\u5BFC\u5165', file: id + '.mp3', addedAt: Date.now() })
  writeIndex(songs)
  return { ok: true, status: 200, body: { ok: true, id, title, artist: '\u5DF2\u5BFC\u5165', src: '/dsh-music/uploads/' + id + '.mp3' } }
}

function isSafeUrlScheme(s) {
  try { const u = new URL(s); return u.protocol === 'http:' || u.protocol === 'https:' } catch (e) { return false }
}

async function fetchMp3FromUrl(rawUrl, depth) {
  const url = String(rawUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: '\u53EA\u652F\u6301 http/https \u94FE\u63A5' }
  const ctrl = new AbortController()
  const timer = setTimeout(() => { try { ctrl.abort() } catch (e) {} }, 20000)
  try {
    const r = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; dsh-yzmusic-dock)' } })
    const ct = String(r.headers.get('content-type') || '').toLowerCase()
    if (/^(audio|application\/ogg|application\/octet-stream)/.test(ct) || ct === '') {
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length && buf.length <= MAX_BYTES && isMp3Buffer(buf)) {
        let fname = fileNameFromHeaders({ 'x-filename': r.headers.get('content-disposition') || '' })
        if (!fname) {
          try { fname = decodeURIComponent(new URL(url).pathname.split('/').pop() || '') } catch (e) { fname = '' }
        }
        if (!/\.mp3$/i.test(fname)) fname = (fname || 'music') + '.mp3'
        return { ok: true, buffer: buf, filename: fname }
      }
      return { ok: false, error: '\u76F4\u63A5\u94FE\u63A5\u8FD4\u56DE\u7684\u4E0D\u662F MP3 \u6D41\uff08\u53EF\u80FD\u662F\u7F51\u9875\uff09' }
    }
    if (typeof depth === 'number' && depth <= 0) return { ok: false, error: '\u8BE5\u94FE\u63A5\u6CA1\u6709\u627E\u5230\u53EF\u4E0B\u8F7D\u7684 MP3' }
    const html = (await r.text()).slice(0, 300000)
    const cand = []
    const re = /<meta[^>]+(?:property|name)=["']?(?:og:)?(?:audio|video)[^>]*>/gi
    let m
    while ((m = re.exec(html))) {
      const mm = /content=["']([^"']+)["']/i.exec(m[0])
      if (mm && isSafeUrlScheme(decodeHtmlEntities(mm[1]))) cand.push(decodeHtmlEntities(mm[1]))
    }
    const re2 = /["'](https?:\/\/[^"'\s<>]+\.mp3(?:\?[^"'\s<>]*)?)["']/gi
    while ((m = re2.exec(html))) { if (isSafeUrlScheme(m[1])) cand.push(m[1]) }
    const re3 = /(?:下载|download)[^<]{0,200}/gi
    void re3
    const tried = {}
    for (const c of cand.slice(0, 5)) {
      if (tried[c]) continue
      tried[c] = 1
      const rr = await fetchMp3FromUrl(c, (typeof depth === 'number' ? depth : 1) - 1)
      if (rr.ok) return rr
    }
    return { ok: false, error: '\u9875\u9762\u91CC\u6CA1\u6709\u76F4\u63A5\u7684 MP3 \u6587\u4EF6\u5730\u5740' }
  } catch (e) {
    return { ok: false, error: (e && e.name === 'AbortError') ? '\u4E0B\u8F7D\u8D85\u65F6' : ('\u4E0B\u8F7D\u5931\u8D25: ' + ((e && e.message) || e)) }
  } finally { clearTimeout(timer) }
}

export function apply(ctx) {
  if (!ctx || typeof ctx.inject !== 'function') return
  try {
    ctx.inject(['webServer'], (c) => {
      const webServer = c.webServer || (c.get && c.get('webServer'))
      if (!webServer || typeof webServer.register !== 'function') return

      const dispose = []

      // 歌单 / 导入 / 删除接口
      dispose.push(webServer.register({
        kind: 'exact',
        path: '/dsh-music-api',
        handler: async (req, res) => {
          try {
            const u = new URL(req.url || '/', 'http://localhost')
            const op = u.searchParams.get('op') || ''
            if (req.method !== 'GET' && !isSameOrigin(req)) { sendJson(res, { ok: false, error: '\u8DE8\u7AD9\u8BF7\u6C42\u88AB\u62D2\u7EDD' }, 403); return }
            if (op === 'ping') {
              let writable = false
              let writeError
              try { ensureDir(); const p = join(UPLOAD_DIR, '.ping_' + process.pid); writeFileSync(p, 'ok'); unlinkSync(p); writable = true } catch (e) { writeError = e && e.message ? e.message : String(e) }
              sendJson(res, { ok: true, dir: UPLOAD_DIR, writable, writeError, indexFile: INDEX_FILE, stored: readIndex().songs.length, platform: process.platform, cwd: process.cwd() })
              return
            }
            if (op === 'list') {
              const entry = readIndex()
              const all = entry.songs
              const songs = all.filter((s) => existsSync(fileFor(s.id))).map((s) => ({ id: s.id, title: s.title, artist: s.artist || '\u5DF2\u5BFC\u5165', src: '/dsh-music/uploads/' + s.id + '.mp3' }))
              sendJson(res, { ok: true, songs, stored: all.length, missing: all.length - songs.length, dir: UPLOAD_DIR, readError: entry.error || undefined })
              return
            }
            if (op === 'upload' && req.method === 'POST') {
              const body = await readRawBody(req, MAX_BYTES)
              const saved = saveUpload(body, fileNameFromHeaders(req.headers))
              sendJson(res, saved.ok ? saved.body : { ok: false, error: saved.error }, saved.ok ? 200 : saved.status)
              return
            }
            if (op === 'importurl' && req.method === 'POST') {
              let payload = {}
              try { payload = JSON.parse((await readRawBody(req, 8192)).toString('utf8') || '{}') || {} } catch (e) { payload = {} }
              const url = String(payload.url || '').trim()
              if (!url) { sendJson(res, { ok: false, error: '\u8BF7\u586B\u5199\u94FE\u63A5' }, 400); return }
              const got = await fetchMp3FromUrl(url, 1)
              if (!got.ok) { sendJson(res, { ok: false, error: got.error }, 400); return }
              let fname = got.filename
              if (payload.title) {
                const t = cleanTitle(String(payload.title))
                fname = t + '.mp3'
              }
              const saved = saveUpload(got.buffer, fname)
              sendJson(res, saved.ok ? saved.body : { ok: false, error: saved.error }, saved.ok ? 200 : saved.status)
              return
            }
            if (op === 'mp3data' && req.method === 'GET') {
              const id = String(u.searchParams.get('id') || '').replace(/[^a-z0-9]/gi, '')
              const f = id ? fileFor(id) : ''
              if (!f || !existsSync(f)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return }
              const buf = readFileSync(f)
              res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': String(buf.length), 'Cache-Control': 'no-store' })
              res.end(buf)
              return
            }
            if (op === 'delete' && req.method === 'POST') {
              const id = u.searchParams.get('id') || ''
              const songs = readIndex().songs
              const rest = songs.filter((s) => s.id !== id)
              if (rest.length === songs.length) { sendJson(res, { ok: false, error: '\u6CA1\u6709\u8FD9\u9996\u6B4C' }, 404); return }
              writeIndex(rest)
              try { unlinkSync(fileFor(id)) } catch (e) {}
              sendJson(res, { ok: true })
              return
            }
            sendJson(res, { ok: false, error: 'unknown op' }, 404)
          } catch (e) {
            sendJson(res, { ok: false, error: e instanceof Error ? e.message : String(e) }, 400)
          }
        },
      }))

      // 已导入的歌曲文件
      dispose.push(webServer.register({
        kind: 'prefix',
        path: '/dsh-music/uploads',
        handler: async (req, res) => {
          try {
            const rawPath = String((req && req.url) || '').split('?')[0]
            let m = /\/dsh-music\/uploads\/([a-z0-9]+)\.mp3$/i.exec(rawPath)
            if (!m) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return }
            const id = m[1]
            const f = fileFor(id)
            if (!existsSync(f)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return }
            const buf = readFileSync(f)
            res.writeHead(200, {
              'Content-Type': 'audio/mpeg',
              'Content-Length': String(buf.length),
              'Cache-Control': 'no-store',
              'Accept-Ranges': 'none',
            })
            res.end(buf)
          } catch (e) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end('not found')
          }
        },
      }))

      if (c.effect) c.effect(() => dispose.forEach((d) => d && d()))
    })
  } catch (e) {
    try { console.error('[yzmusic-dock] host route registration failed:', e) } catch (e2) {}
  }
}

export default { name: 'dsh-yzmusic-dock', apply }
