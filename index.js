/**
 * Bot WhatsApp "SW HD" — siap deploy ke Render.
 *
 * Cara kerja: bot jalan sebagai perangkat tertaut di akun WhatsApp
 * (Baileys / protokol WhatsApp Web, BUKAN API resmi — WhatsApp tidak
 * menyediakan API resmi untuk posting Status).
 *
 * Pakai:
 * - Mode nomor sendiri: kirim foto/video ke chat "Message yourself",
 *   bot memproses lalu upload sebagai Status WhatsApp kamu.
 * - Mode nomor bot terpisah: pairing pakai nomor bot (WA_NUMBER),
 *   set OWNER_NUMBER = nomor kamu, lalu kirim foto/video ke nomor bot.
 *   Status yang ter-upload adalah Status akun bot.
 *
 * Video diproses ffmpeg (ffmpeg-static): skala maks 720x1280 tanpa
 * upscale, penajaman ringan (unsharp), H.264 ~3,5 Mbps, fps maks 30,
 * AAC 128 kbps — supaya hasil kompres ulang WhatsApp sejernih mungkin.
 * Ini BUKAN jaminan HD murni: WhatsApp tetap bisa mengompres Status.
 *
 * Perintah teks: ping, help / bantuan.
 *
 * Env:
 *   WA_NUMBER     nomor yang di-pairing, format 62xxx (wajib)
 *   OWNER_NUMBER  nomor pemilik bila bot pakai nomor terpisah (opsional)
 *   STATUS_JIDS   daftar nomor penerima Status, pisah koma (opsional;
 *                 default: nomor bot + nomor pemilik)
 *   PORT          port health server (diisi Render otomatis)
 */
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage,
} from '@whiskeysockets/baileys'
import ffmpegPath from 'ffmpeg-static'
import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pino from 'pino'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const AUTH_DIR = path.join(__dirname, 'auth')
const PHONE = (process.env.WA_NUMBER || '').replace(/[^0-9]/g, '')
const OWNER = (process.env.OWNER_NUMBER || '').replace(/[^0-9]/g, '')

// ---------- Health server (Render wajib bind $PORT) ----------
const PORT = process.env.PORT || 3000
http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('OK - Bot SW HD aktif')
  })
  .listen(PORT, () => console.log('Health server jalan di port', PORT))

if (process.env.BOT_DISABLE_WA === '1') {
  console.log('BOT_DISABLE_WA=1: koneksi WhatsApp dilewati (mode tes lokal).')
} else {
  startBot()
}

// ---------- Util ----------
const jidOf = (num) => `${num}@s.whatsapp.net`
const numOfJid = (jid) => (jid || '').split('@')[0].split(':')[0]

function statusRecipients(sock) {
  const fromEnv = (process.env.STATUS_JIDS || '')
    .split(',')
    .map((s) => s.replace(/[^0-9]/g, ''))
    .filter(Boolean)
    .map(jidOf)
  if (fromEnv.length) return fromEnv
  const list = new Set()
  if (sock.user?.id) list.add(jidOf(numOfJid(sock.user.id)))
  if (OWNER) list.add(jidOf(OWNER))
  if (PHONE) list.add(jidOf(PHONE))
  return [...list]
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('Binary ffmpeg-static tidak ditemukan'))
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (d) => {
      err += d.toString()
      if (err.length > 8000) err = err.slice(-8000)
    })
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg gagal (kode ${code}): ${err.slice(-500)}`))
    )
  })
}

async function processVideo(inputBuf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swhd-'))
  const input = path.join(dir, 'input')
  const output = path.join(dir, 'output.mp4')
  fs.writeFileSync(input, inputBuf)
  try {
    await runFfmpeg([
      '-y',
      '-i', input,
      '-vf',
      // Maks 720x1280, tanpa upscale, aspek dipertahankan, dimensi genap,
      // fps maks 30, penajaman ringan agar detail tahan kompres WA.
      "scale=w='min(720,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease," +
        'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30,unsharp=5:5:0.8:5:5:0.0,format=yuv420p',
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-preset', 'veryfast',
      '-b:v', '3500k',
      '-maxrate', '3500k',
      '-bufsize', '7000k',
      '-g', '60',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      output,
    ])
    return fs.readFileSync(output)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function downloadMedia(mediaMsg, type) {
  const stream = await downloadContentFromMessage(mediaMsg, type)
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

// Antrian sederhana: proses satu media dalam satu waktu (Render free lemah).
let queue = Promise.resolve()
const enqueue = (job) => {
  queue = queue.then(job, job)
  return queue
}

// ---------- Bot ----------
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Bot SW HD', 'Chrome', '1.0.0'],
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
  })
  sock.ev.on('creds.update', saveCreds)

  let pairingTried = false
  async function requestPairing() {
    if (sock.authState.creds.registered || pairingTried) return
    pairingTried = true
    if (!PHONE) {
      console.log('WA_NUMBER belum diisi. Set env WA_NUMBER=62xxx di Render, lalu redeploy.')
      return
    }
    // Beri jeda agar socket siap sebelum minta kode pairing.
    await new Promise((r) => setTimeout(r, 3000))
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        const code = await sock.requestPairingCode(PHONE)
        console.log('========================================')
        console.log('KODE PAIRING WA:', code)
        console.log('Masukkan di WhatsApp > Perangkat tertaut >')
        console.log('Tautkan perangkat > Tautkan dengan nomor telepon.')
        console.log('========================================')
        return
      } catch (e) {
        console.log(`Gagal minta kode pairing (percobaan ${attempt}/8):`, e.message)
        await new Promise((r) => setTimeout(r, 5000))
      }
    }
    console.log('Gagal minta kode pairing setelah 8 percobaan. Restart service untuk coba lagi.')
  }

  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect } = u
    if (connection === 'connecting') requestPairing()
    if (connection === 'open') console.log('TERHUBUNG sebagai:', sock.user?.id)
    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode
      console.log('Koneksi tertutup, kode:', reason)
      if (reason === DisconnectReason.loggedOut) {
        console.log('Logged out. Hapus folder auth/ (redeploy bersih) dan pairing ulang.')
      } else if (!global.__swhdRestartPending) {
        global.__swhdRestartPending = true
        console.log('Restart bot dalam 5 detik...')
        setTimeout(() => {
          global.__swhdRestartPending = false
          startBot()
        }, 5000)
      }
    }
  })

  const sentIds = new Set()
  async function reply(jid, text) {
    const sent = await sock.sendMessage(jid, { text })
    if (sent?.key?.id) sentIds.add(sent.key.id)
  }

  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const msg of messages) {
      enqueue(() => handleMessage(sock, msg, reply, sentIds)).catch((e) =>
        console.log('Error proses pesan:', e.message)
      )
    }
  })
}

async function handleMessage(sock, msg, reply, sentIds) {
  const jid = msg.key.remoteJid
  if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') return
  if (msg.key.id && sentIds.has(msg.key.id)) return // abaikan balasan bot sendiri

  const selfJid = sock.user?.id ? jidOf(numOfJid(sock.user.id)) : null
  const isSelfChat = jid === selfJid
  const senderNum = numOfJid(msg.key.participant || jid)
  const isOwner = OWNER && senderNum === OWNER && !msg.key.fromMe
  // Hanya layani chat diri sendiri, atau DM dari nomor pemilik ke nomor bot.
  if (!isSelfChat && !isOwner) return

  const m = msg.message
  if (!m) return
  const text = (m.conversation || m.extendedTextMessage?.text || '').trim()
  const low = text.toLowerCase()

  if (low === 'ping') return reply(jid, '🤖 Bot SW HD aktif ✅')
  if (low === 'help' || low === 'bantuan' || low === '/help') {
    return reply(
      jid,
      '🤖 *Bot SW HD*\n\n' +
        'Kirim foto/video ke chat ini, bot memprosesnya (video: maks 720x1280, ' +
        'penajaman ringan, bitrate tinggi) lalu upload sebagai Status WhatsApp.\n\n' +
        'Perintah:\n• ping — cek bot aktif\n• help / bantuan — bantuan ini\n\n' +
        'Catatan: video Status maks ~90 detik. WhatsApp tetap bisa mengompres ' +
        'ulang, bot hanya memaksimalkan kejernihan hasil akhirnya.'
    )
  }

  const img = m.imageMessage
  const vid = m.videoMessage
  if (!img && !vid) return
  const caption = img?.caption || vid?.caption || ''
  const recipients = statusRecipients(sock)
  const opts = { statusJidList: recipients }

  try {
    if (img) {
      console.log('Proses foto untuk Status, caption:', caption)
      const buf = await downloadMedia(img, 'image')
      await sock.sendMessage('status@broadcast', { image: buf, caption }, opts)
    } else {
      console.log('Proses video untuk Status, caption:', caption)
      await reply(jid, '🤖 Video diterima, lagi diproses biar jernih...')
      const raw = await downloadMedia(vid, 'video')
      let out
      try {
        out = await processVideo(raw)
      } catch (e) {
        console.log('ffmpeg gagal, upload file asli:', e.message)
        out = raw
      }
      await sock.sendMessage('status@broadcast', { video: out, caption }, opts)
    }
    await reply(jid, '✅ Sudah di-upload ke Status WhatsApp.')
  } catch (e) {
    console.log('Gagal upload Status:', e.message)
    await reply(jid, '❌ Gagal upload Status: ' + e.message).catch(() => {})
  }
}
