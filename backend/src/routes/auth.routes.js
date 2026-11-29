const express = require('express');
const bcrypt = require('bcryptjs');
const { read, write } = require('../db');
const { signToken, authMiddleware, ownerOnly } = require('../auth');
const { requestOtp, verifyOtp, consumeResetToken, normalizeContact } = require('../otp');

const router = express.Router();

function publicUser(u) {
  return {
    name: u.name,
    contact: u.contact,
    waNumber: u.waNumber || null,
    createdAt: u.createdAt || null,
    isPremium: u.isPremium,
    premiumExpiry: u.premiumExpiry,
    isOwner: u.contact === process.env.OWNER_CONTACT
  };
}

// ---------- PENDAFTARAN: KIRIM OTP DULU (WA utk no HP, Email utk email) ----------
router.post('/register/send-otp', async (req, res) => {
  try {
    const { name, contact, password } = req.body;
    if (!name || !contact || !password) return res.status(400).json({ error: 'Semua kolom wajib diisi!' });
    if (password.length < 6) return res.status(400).json({ error: 'Kata sandi minimal harus terdiri dari 6 karakter!' });

    const contactTrimmed = contact.trim();
    const isEmailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactTrimmed);
    const isPhoneOk = !isEmailOk && /^[+]?[0-9\s\-()]{9,20}$/.test(contactTrimmed);
    if (!isEmailOk && !isPhoneOk) {
      return res.status(400).json({ error: 'Format Email / No HP tidak valid!' });
    }

    // Normalisasi kontak agar seragam saat disimpan
    const normalizedContact = normalizeContact(contactTrimmed);

    const db = read();
    if (normalizedContact === process.env.OWNER_CONTACT || normalizedContact === normalizeContact(process.env.OWNER_PHONE)) {
      return res.status(400).json({ error: 'Kontak ini sudah dipakai sistem.' });
    }
    if (db.users.find(u => u.contact === normalizedContact || u.contact === contactTrimmed)) {
      return res.status(409).json({ error: 'Akun dengan No HP/Email ini sudah terdaftar.' });
    }

    const via = await requestOtp(normalizedContact, { allowNewContact: true });
    // PENTING: baca ulang db SETELAH requestOtp menulis OTP ke file,
    // kalau tidak, write(db) di bawah akan menimpa OTP yang baru disimpan.
    const dbFresh = read();
    dbFresh.pendingRegistrations = dbFresh.pendingRegistrations || {};
    dbFresh.pendingRegistrations[normalizedContact] = {
      name,
      contact: normalizedContact,
      passHash: await bcrypt.hash(password, 10),
      createdAt: Date.now()
    };
    write(dbFresh);

    res.json({
      ok: true,
      via: via.via,
      message: via.via === 'email'
        ? 'Kode OTP telah dikirim ke Email Anda. Cek Inbox / Spam ya!'
        : 'Kode OTP telah dikirim ke WhatsApp Anda.'
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------- PENDAFTARAN: VERIFIKASI OTP -> AKUN BARU DIBUAT ----------
router.post('/register/verify', async (req, res) => {
  try {
    let { contact, otp } = req.body;
    if (!contact || !otp) return res.status(400).json({ error: 'Kontak dan kode OTP wajib diisi.' });

    // PENTING: Normalisasi kontak agar cocok dengan kunci saat request OTP
    const normalizedContact = normalizeContact(contact);

    const db = read();
    const draft = (db.pendingRegistrations || {})[normalizedContact];
    if (!draft) return res.status(404).json({ error: 'Data pendaftaran tidak ditemukan. Ulangi dari awal.' });
    if (Date.now() - draft.createdAt > 30 * 60 * 1000) {
      delete db.pendingRegistrations[normalizedContact];
      write(db);
      return res.status(400).json({ error: 'Sesi pendaftaran kedaluwarsa. Ulangi dari awal.' });
    }

    // Verifikasi OTP menggunakan kontak yang sudah dinormalisasi
    await verifyOtp(normalizedContact, otp);

    if (db.users.find(u => u.contact === normalizedContact)) {
      delete db.pendingRegistrations[normalizedContact];
      write(db);
      return res.status(409).json({ error: 'Akun ini baru saja terdaftar. Silakan masuk.' });
    }

    const newUser = {
      name: draft.name,
      contact: normalizedContact,
      waNumber: /^[0-9+]{8,15}$/.test(normalizedContact) ? normalizedContact : null,
      passHash: draft.passHash,
      createdAt: Date.now(),
      isPremium: false,
      premiumExpiry: null,
      customList: []
    };
    db.users.push(newUser);
    delete db.pendingRegistrations[normalizedContact];
    write(db);

    res.json({ ok: true, message: 'Pendaftaran berhasil! Silakan masuk.' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------- LOGIN ----------
router.post('/login', async (req, res) => {
  try {
    const { contact, password } = req.body;
    const normalizedContact = normalizeContact(contact);
    const db = read();

    const OWNER_CONTACT = process.env.OWNER_CONTACT;
    const OWNER_PHONE = process.env.OWNER_PHONE;

    if (normalizedContact === OWNER_CONTACT || normalizedContact === normalizeContact(OWNER_PHONE)) {
      let owner = db.users.find(u => u.contact === OWNER_CONTACT);
      if (!owner) {
        const passHash = await bcrypt.hash(process.env.OWNER_INITIAL_PASSWORD || 'owner123w', 10);
        owner = {
          name: 'Aldo (Owner Utama)',
          contact: OWNER_CONTACT,
          waNumber: OWNER_PHONE,
          passHash,
          createdAt: Date.now(),
          isPremium: true,
          premiumExpiry: 9999999999999,
          customList: []
        };
        db.users.push(owner);
        write(db);
      }
      const match = await bcrypt.compare(password, owner.passHash);
      if (!match) return res.status(401).json({ error: 'No HP / Email atau Kata Sandi salah!' });
      const token = signToken(owner);
      return res.json({ ok: true, token, user: publicUser(owner) });
    }

    const user = db.users.find(u => u.contact === normalizedContact || u.contact === contact);
    if (!user) return res.status(401).json({ error: 'No HP / Email atau Kata Sandi salah!' });

    const match = await bcrypt.compare(password, user.passHash);
    if (!match) return res.status(401).json({ error: 'No HP / Email atau Kata Sandi salah!' });

    if (user.isPremium && user.premiumExpiry && Date.now() > user.premiumExpiry) {
      user.isPremium = false;
      user.premiumExpiry = null;
      write(db);
    }

    const token = signToken(user);
    res.json({ ok: true, token, user: publicUser(user) });
  } catch (e) {
    res.status(500).json({ error: 'Terjadi kesalahan server: ' + e.message });
  }
});

// ---------- ME ----------
router.get('/me', authMiddleware, (req, res) => {
  const db = read();
  const user = db.users.find(u => u.contact === req.authContact);
  if (!user) return res.status(404).json({ error: 'User tidak ditemukan.' });
  res.json({ ok: true, user: publicUser(user) });
});

// ---------- OWNER: daftar semua akun terdaftar ----------
router.get('/list', authMiddleware, (req, res) => {
  if (req.authContact !== process.env.OWNER_CONTACT) {
    return res.status(403).json({ error: 'Hanya Owner yang bisa melihat daftar akun.' });
  }
  const db = read();
  const users = db.users.map(u => ({
    name: u.name,
    contact: u.contact,
    createdAt: u.createdAt || null,
    isPremium: u.isPremium,
    premiumExpiry: u.premiumExpiry,
    jumlahKustomisasi: (u.customList || []).length
  }));
  res.json({ ok: true, users });
});

// ---------- OWNER: hapus akun user terdaftar ----------
router.delete('/list/:contact', authMiddleware, (req, res) => {
  if (req.authContact !== process.env.OWNER_CONTACT) {
    return res.status(403).json({ error: 'Hanya Owner yang bisa menghapus akun.' });
  }
  const db = read();
  const target = normalizeContact(req.params.contact);

  if (target === process.env.OWNER_CONTACT || target === normalizeContact(process.env.OWNER_PHONE)) {
    return res.status(400).json({ error: 'Akun Owner tidak bisa dihapus.' });
  }

  const idx = db.users.findIndex(u => u.contact === target || u.contact === req.params.contact);
  if (idx === -1) return res.status(404).json({ error: 'Akun tidak ditemukan.' });

  db.users.splice(idx, 1);
  db.paymentRequests = (db.paymentRequests || []).filter(p => p.contact !== target && p.contact !== req.params.contact);
  write(db);

  res.json({ ok: true, message: `Akun ${req.params.contact} berhasil dihapus.` });
});

// ---------- OWNER: BERI / CABUT PREMIUM SECARA MANUAL ----------
router.post('/list/:contact/premium', authMiddleware, ownerOnly, (req, res) => {
  const db = read();
  const target = normalizeContact(req.params.contact);
  const user = db.users.find(u => u.contact === target || u.contact === req.params.contact);
  if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });

  const action = req.body.action;
  const days = Number(req.body.days) || 0;

  if (action === 'grant') {
    const durationDays = days > 0 ? days : Number(process.env.PREMIUM_DURATION_DAYS || 60);
    const remaining = user.premiumExpiry ? Math.max(0, user.premiumExpiry - Date.now()) : 0;
    user.isPremium = true;
    user.premiumExpiry = Date.now() + remaining + durationDays * 24 * 60 * 60 * 1000;
    write(db);
    return res.json({ ok: true, message: `Premium ${durationDays} hari diaktifkan untuk ${req.params.contact}.` });
  }

  if (action === 'revoke') {
    user.isPremium = false;
    user.premiumExpiry = null;
    write(db);
    return res.json({ ok: true, message: `Premium ${req.params.contact} dicabut. Akun kembali jadi FREE.` });
  }

  res.status(400).json({ error: 'Aksi tidak dikenal (pakai action: grant / revoke).' });
});

// ---------- LUPA PASSWORD: KIRIM OTP ----------
router.post('/forgot/send-otp', async (req, res) => {
  try {
    const { contact } = req.body;
    if (!contact) return res.status(400).json({ error: 'Masukkan nomor WhatsApp atau Email yang valid!' });
    const normalizedContact = normalizeContact(contact);
    const via = await requestOtp(normalizedContact);
    const message = (via && via.via === 'email')
      ? 'Kode OTP telah dikirim ke Email Anda. Cek folder Inbox (atau Spam) ya!'
      : 'Kode OTP telah dikirim ke WhatsApp Anda.';
    res.json({ ok: true, via: via.via, message });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------- LUPA PASSWORD: VERIFIKASI OTP ----------
router.post('/forgot/verify-otp', async (req, res) => {
  try {
    const { contact, otp } = req.body;
    if (!contact || !otp) return res.status(400).json({ error: 'Kontak dan kode OTP wajib diisi.' });
    const normalizedContact = normalizeContact(contact);
    const resetToken = await verifyOtp(normalizedContact, otp.trim());
    res.json({ ok: true, resetToken });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------- LUPA PASSWORD: SIMPAN PASSWORD BARU ----------
router.post('/forgot/reset-password', async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter!' });
    }
    const contact = consumeResetToken(resetToken);
    const db = read();

    if (contact === process.env.OWNER_CONTACT || contact === normalizeContact(process.env.OWNER_PHONE)) {
      let owner = db.users.find(u => u.contact === process.env.OWNER_CONTACT);
      const passHash = await bcrypt.hash(newPassword, 10);
      if (owner) {
        owner.passHash = passHash;
      } else {
        db.users.push({
          name: 'Aldo (Owner Utama)',
          contact: process.env.OWNER_CONTACT,
          waNumber: process.env.OWNER_PHONE,
          passHash,
          isPremium: true,
          premiumExpiry: 9999999999999,
          customList: []
        });
      }
      write(db);
      return res.json({ ok: true, message: 'Kata sandi Owner berhasil diperbarui.' });
    }

    const user = db.users.find(u => u.contact === contact);
    if (!user) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    user.passHash = await bcrypt.hash(newPassword, 10);
    write(db);
    res.json({ ok: true, message: 'Kata sandi baru berhasil disimpan! Silakan masuk kembali.' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;