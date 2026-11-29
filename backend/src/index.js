require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken'); // untuk memverifikasi token di endpoint /api/videos

const authRoutes = require('./routes/auth.routes');
const paymentRoutes = require('./routes/payment.routes');
const templateRoutes = require('./routes/templates.routes');
const customsRoutes = require('./routes/customs.routes');

const app = express();

// PENTING: kalau dijalankan di belakang proxy/hosting (nginx, Render, dll),
// tanpa ini SEMUA pengunjung dianggap 1 IP yang sama -> rate limit gampang
// kena walau baru buka web pertama kali. 'trust proxy' bikin express-rate-limit
// memakai IP asli tiap pengunjung dari header X-Forwarded-For.
app.set('trust proxy', 1);

// ---------- KEAMANAN (penting untuk hosting) ----------
// helmet: pasang HTTP header keamanan otomatis (anti-XSS header, anti-clickjacking, dll.)
app.use(helmet({
  contentSecurityPolicy: false, // template user butuh inline script, CSP dimatikan
  crossOriginEmbedderPolicy: false
}));

// rate limit: batasi request per IP supaya tidak bisa di-spam / brute-force
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // jendela 15 menit
  max: 100,                 // maksimal 100 request auth per IP (longgar supaya pendaftar baru tidak kena)
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Terlalu banyak percobaan. Coba lagi dalam 15 menit.' }
});
const generalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 menit
  max: 120,            // maksimal 120 request per IP per menit
  standardHeaders: true,
  legacyHeaders: false
});
app.use(generalLimiter);
app.use('/api/auth', authLimiter);

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// ---------- ROUTE API ----------
app.use('/api/auth', authRoutes);          // register, login, lupa password (OTP WA)
app.use('/api/payment', paymentRoutes);    // pembayaran premium DANA
app.use('/api/templates', templateRoutes); // template publik (Owner)
app.use('/api/customs', customsRoutes);    // kustomisasi pribadi tiap user

// Foto bukti transfer (hanya untuk admin lihat lewat panel, path acak/tidak ditebak)
const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : (process.env.DATA_DIR
      ? path.join(path.resolve(process.env.DATA_DIR), 'payment-proof')
      : path.join(__dirname, '..', 'uploads', 'payment-proof'));
app.use('/uploads/payment-proof', express.static(UPLOAD_DIR));

// Folder video dashboard: Owner tinggal taruh file .mp4/.webm di
// server/public/videos — TANPA perlu mengubah kode apa pun.
app.use('/videos', express.static(path.join(__dirname, '..', 'public', 'videos')));

// Daftar video dashboard (khusus user yang sudah login).
// Owner tinggal menaruh file .mp4/.webm di folder server/public/videos —
// daftar ini otomatis ikut bertambah tanpa mengubah kode.
const fs = require('fs');
app.get('/api/videos', (req, res) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Silakan masuk dulu.' });
  try {
    jwt.verify(header.slice(7), process.env.JWT_SECRET || 'dev-secret-JANGAN-DIPAKAI-DI-PRODUKSI');
  } catch (e) {
    return res.status(401).json({ error: 'Sesi tidak valid.' });
  }
  const dir = path.join(__dirname, '..', 'public', 'videos');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const files = fs.readdirSync(dir)
    .filter(f => /\.(mp4|webm|ogg|mov)$/i.test(f))
    .sort();
  res.json({ ok: true, videos: files });
});

// Frontend statis
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/health', (req, res) => res.json({ ok: true, time: Date.now() }));

// ================= SHARE PAGE (NAMA LINK PILIHAN USER) =================
// Endpoint JSON untuk membuka link html://Buatkamu di dalam aplikasi / web
const { read: readDb } = require('./db');
const { sanitizeSlug } = require('./render');

app.get('/api/share/:slug', (req, res) => {
  const db = readDb();
  const key = sanitizeSlug(req.params.slug);
  const page = key ? (db.sharePages || {})[key] : null;
  if (!page) {
    return res.status(404).json({ error: 'Halaman tidak ditemukan. Periksa kembali nama link html:// kamu.' });
  }
  res.json({
    ok: true,
    slug: key,
    displaySlug: page.displaySlug || req.params.slug,
    html: page.html
  });
});

// http://situs/Buatkamu -> langsung kirim halaman hasil template yang sudah
// JADI (view-only). Didaftarkan PALING AKHIR supaya tidak menabrak
// route API / static / health, tapi tetap menangkap slug apa pun.
app.get('/:slug', (req, res) => {
  const db = readDb();
  const key = sanitizeSlug(req.params.slug);
  const page = key ? (db.sharePages || {})[key] : null;
  if (!page) return res.status(404).send('<h2 style="font-family:sans-serif;background:#07060a;color:#f3ecdd;padding:40px;text-align:center;">404 - Halaman tidak ditemukan. Link mungkin salah atau sudah dihapus.</h2>');
  res.send(page.html);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Server berjalan di http://localhost:${PORT}`);
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.includes('ganti-dengan')) {
    console.warn('⚠️  JWT_SECRET masih default — GANTI di .env agar token login tidak bisa dipalsukan!');
  }
  if (!process.env.FONNTE_TOKEN || process.env.FONNTE_TOKEN.includes('isi-token')) {
    console.warn('⚠️  FONNTE_TOKEN belum diisi — fitur kirim OTP WhatsApp belum akan berfungsi sampai diisi di .env');
  }
});
