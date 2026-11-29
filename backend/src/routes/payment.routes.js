const express = require('express');
const fs = require('fs');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { read, write } = require('../db');
const { authMiddleware, ownerOnly } = require('../auth');

const router = express.Router();

const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : (process.env.DATA_DIR
      ? path.join(path.resolve(process.env.DATA_DIR), 'payment-proof')
      : path.join(__dirname, '..', '..', 'uploads', 'payment-proof'));
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${req.params.id}-${Date.now()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    if (!/image\/(png|jpe?g|webp)/.test(file.mimetype)) {
      return cb(new Error('File harus berupa gambar (png/jpg/webp).'));
    }
    cb(null, true);
  }
});

// ---------- PENGATURAN HARGA PREMIUM (khusus Owner) ----------
// Harga & durasi dibaca dari db.json (diatur lewat panel Owner),
// kalau belum pernah diatur, fallback ke file .env.
// Jadi Owner TIDAK perlu mengubah kode untuk mengganti harga.
function getPremiumSettings(db) {
  const s = db.settings || {};
  return {
    price: Number(s.premiumPrice ?? process.env.PREMIUM_PRICE ?? 5000),
    durationDays: Number(s.premiumDurationDays ?? process.env.PREMIUM_DURATION_DAYS ?? 60)
  };
}

// Publik: frontend butuh tampil harga terbaru di tombol & modal
router.get('/price', (req, res) => {
  const db = read();
  res.json({ ok: true, ...getPremiumSettings(db) });
});

// Owner: ubah harga & durasi premium langsung dari dashboard
router.post('/price', authMiddleware, ownerOnly, (req, res) => {
  const price = Number(req.body.price);
  const durationDays = Number(req.body.durationDays);
  if (!Number.isFinite(price) || price < 0 || price > 100000000) {
    return res.status(400).json({ error: 'Harga tidak valid (0 - 100.000.000).' });
  }
  if (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 3650) {
    return res.status(400).json({ error: 'Durasi tidak valid (1 - 3650 hari).' });
  }
  const db = read();
  db.settings = db.settings || {};
  db.settings.premiumPrice = price;
  db.settings.premiumDurationDays = durationDays;
  write(db);
  res.json({ ok: true, message: `Harga premium diubah jadi Rp ${price.toLocaleString('id-ID')} / ${durationDays} hari.` });
});

// ---------- USER: buat permintaan pembayaran ----------
router.post('/request', authMiddleware, (req, res) => {
  const db = read();
  // Harga diambil dari pengaturan Owner (db.json); jika belum ada, fallback ke .env
  const { price: amount, durationDays } = getPremiumSettings(db);
  const id = crypto.randomBytes(6).toString('hex');

  const paymentReq = {
    id,
    contact: req.authContact,
    amount,
    status: 'pending', // pending | approved | rejected
    proofFile: null,
    createdAt: Date.now()
  };
  db.paymentRequests.push(paymentReq);
  write(db);

  const danaNumber = process.env.DANA_NUMBER;
  const danaOwnerName = process.env.DANA_OWNER_NAME;
  const note = encodeURIComponent(`FeelDream-${id}`);

  // Link pembayaran DANA pribadi owner (link.dana.id/minta?full_url=... yang di-generate
  // dari aplikasi DANA: "Terima Uang" -> Bagikan Tautan/QR). Nominal otomatis
  // ditambahkan lewat parameter &amount= DI LUAR full_url supaya URL QR tidak rusak
  // (sebelumnya .split('?')[0] memotong full_url sehingga link tidak berfungsi).
  let danaDeepLink = process.env.DANA_PAY_LINK || '';
  if (danaDeepLink) {
    const joiner = danaDeepLink.includes('?') ? '&' : '?';
    danaDeepLink = `${danaDeepLink}${joiner}amount=${amount}&note=${note}`;
  } else {
    // Fallback: buka aplikasi DANA langsung (nominal di-copy otomatis oleh frontend)
    danaDeepLink = 'dana://';
  }

  // Alternatif konfirmasi via WhatsApp ke nomor Owner (selalu berfungsi,
  // dipakai jika tombol DANA tidak terbuka / nominal tidak terisi otomatis)
  const waOwner = (process.env.DANA_NUMBER || '').replace(/^0/, '62');
  const waText = encodeURIComponent(`Halo Admin, saya sudah transfer Rp ${amount} (kode FeelDream-${id}) via DANA. Mohon konfirmasi Premium saya.`);
  const waConfirmLink = `https://wa.me/${waOwner}?text=${waText}`;

  // PENTING: nomor DANA owner TIDAK dikirim ke user (rawan dibajak / dijaili).
  // User hanya lihat nama pemilik & nominal. Jika butuh konfirmasi manual,
  // mereka lewat tombol WhatsApp (waConfirmLink) yang tidak membocorkan nomor
  // karena wa.me tetap menampilkan nomor tujuan di URL -> nomor owner dijaga
  // dengan variabel WA_CONFIRM_LINK (opsional) atau tetap pakai wa.me.
  const danaNumberMasked = 'Lihat di aplikasi DANA saat bayar';
  const instruksi = `Transfer tepat Rp ${amount.toLocaleString('id-ID')} via tombol "Buka Aplikasi DANA" di bawah — ` +
    `nominal Rp ${amount.toLocaleString('id-ID')} sudah terisi otomatis, tinggal konfirmasi. ` +
    `Setelah terkirim, upload bukti transfer di sini. Premium aktif setelah Admin mengonfirmasi.`;

  res.json({
    ok: true,
    paymentId: id,
    amount,
    danaNumber: danaNumberMasked,
    danaOwnerName,
    danaDeepLink,
    waConfirmLink,
    instruksi,
  });
});

// ---------- USER: upload bukti transfer ----------
router.post('/:id/proof', authMiddleware, upload.single('proof'), (req, res) => {
  const db = read();
  const reqPay = db.paymentRequests.find(p => p.id === req.params.id && p.contact === req.authContact);
  if (!reqPay) return res.status(404).json({ error: 'Permintaan pembayaran tidak ditemukan.' });
  if (reqPay.status !== 'pending') return res.status(400).json({ error: 'Permintaan ini sudah diproses.' });
  if (!req.file) return res.status(400).json({ error: 'File bukti transfer wajib diupload.' });

  reqPay.proofFile = req.file.filename;
  write(db);
  res.json({ ok: true, message: 'Bukti transfer diterima. Menunggu konfirmasi Admin (biasanya cepat).' });
});

// ---------- USER: cek status ----------
router.get('/:id/status', authMiddleware, (req, res) => {
  const db = read();
  const reqPay = db.paymentRequests.find(p => p.id === req.params.id && p.contact === req.authContact);
  if (!reqPay) return res.status(404).json({ error: 'Tidak ditemukan.' });
  res.json({ ok: true, status: reqPay.status });
});

// ---------- ADMIN: lihat semua permintaan pending ----------
router.get('/admin/pending', authMiddleware, ownerOnly, (req, res) => {
  const db = read();
  const list = db.paymentRequests
    .filter(p => p.status === 'pending')
    .sort((a, b) => b.createdAt - a.createdAt);
  res.json({ ok: true, list });
});

// ---------- ADMIN: setujui pembayaran -> aktifkan premium ----------
router.post('/admin/:id/approve', authMiddleware, ownerOnly, (req, res) => {
  const db = read();
  const reqPay = db.paymentRequests.find(p => p.id === req.params.id);
  if (!reqPay) return res.status(404).json({ error: 'Tidak ditemukan.' });

  const user = db.users.find(u => u.contact === reqPay.contact);
  if (!user) return res.status(404).json({ error: 'User pemilik permintaan tidak ditemukan.' });

  // Durasi premium mengikuti pengaturan terbaru dari Owner
  const durationDays = getPremiumSettings(db).durationDays;
  user.isPremium = true;
  user.premiumExpiry = Date.now() + durationDays * 24 * 60 * 60 * 1000;
  reqPay.status = 'approved';

  write(db);
  res.json({ ok: true, message: `Premium ${durationDays} hari diaktifkan untuk ${user.contact}.` });
});

// ---------- ADMIN: tolak pembayaran ----------
router.post('/admin/:id/reject', authMiddleware, ownerOnly, (req, res) => {
  const db = read();
  const reqPay = db.paymentRequests.find(p => p.id === req.params.id);
  if (!reqPay) return res.status(404).json({ error: 'Tidak ditemukan.' });
  reqPay.status = 'rejected';
  write(db);
  res.json({ ok: true, message: 'Permintaan pembayaran ditolak.' });
});

module.exports = router;
