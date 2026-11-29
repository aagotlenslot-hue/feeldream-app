const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fetch = require('node-fetch');
const nodemailer = require('nodemailer');
const { read, write } = require('./db');

const OTP_TTL_MS = 5 * 60 * 1000;      // OTP berlaku 5 menit
const OTP_MAX_ATTEMPTS = 5;            // maksimal 5x salah coba
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000; // token reset password berlaku 10 menit

function generateOtp() {
  return crypto.randomInt(100000, 999999).toString();
}

function normalizePhone(raw) {
  let p = String(raw || '').replace(/[^0-9]/g, '');
  if (!p) return p;
  if (p.startsWith('0')) p = '62' + p.slice(1);
  if (p.startsWith('8')) p = '62' + p;
  return p;
}

function isEmail(str) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str);
}

function normalizeContact(raw) {
  const c = String(raw || '').trim();
  if (isEmail(c)) return c.toLowerCase();
  return normalizePhone(c);
}

const APP_NAME = process.env.APP_NAME || 'aldotanjungweb';

async function sendOtpWhatsApp(targetPhoneRaw, otp) {
  const token = process.env.FONNTE_TOKEN;
  if (!token || token.includes('isi-token')) {
    throw new Error(
      'FONNTE_TOKEN belum diisi di file .env. Daftar & isi token agar OTP WA bisa terkirim.'
    );
  }
  const target = normalizePhone(targetPhoneRaw);
  const message = `Kode OTP ${APP_NAME} Anda: *${otp}*

Jangan berikan kode ini kepada siapa pun. Berlaku 5 menit.`;

  const resp = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ target, message, footer: '' })
  });

  const result = await resp.json().catch(() => ({}));
  if (!resp.ok || result.status === false) {
    throw new Error('Gagal mengirim WhatsApp OTP: ' + (result.reason || resp.statusText));
  }
  return result;
}

function getMailTransporter() {
  const user = process.env.OTP_GMAIL;
  const pass = process.env.OTP_GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    family: 4, // paksa IPv4 — beberapa jaringan Indonesia gagal IPv6 ke Gmail
    tls: { rejectUnauthorized: false }, // antivirus/proxy lokal menyisipkan sertifikat sendiri
    auth: { user, pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000
  });
}

async function sendOtpEmail(targetEmail, otp) {
  const transporter = getMailTransporter();
  if (!transporter) {
    throw new Error(
      'Pengiriman OTP via Email belum dikonfigurasi. Isi OTP_GMAIL dan OTP_GMAIL_APP_PASSWORD di .env.'
    );
  }
  await transporter.sendMail({
    from: `"${APP_NAME}" <${process.env.OTP_GMAIL}>`,
    to: targetEmail,
    subject: `Kode OTP ${APP_NAME}: ${otp}`,
    text: `Kode OTP verifikasi akun ${APP_NAME} Anda: ${otp}\n\nJangan berikan kode ini kepada siapa pun. Berlaku 5 menit.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border-radius:12px;background:#f7f5fb;">
      <h2 style="color:#d9b25c;margin:0 0 12px;">${APP_NAME}</h2>
      <p>Halo, ini kode OTP untuk verifikasi akun:</p>
      <p style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#111;margin:16px 0;">${otp}</p>
      <p style="color:#666;font-size:13px;">Kode berlaku 5 menit. Jangan berikan kode ini kepada siapa pun.</p>
    </div>`
  });
}

async function requestOtp(contact, opts = {}) {
  const db = read();
  const OWNER_CONTACT = process.env.OWNER_CONTACT;
  const OWNER_PHONE = process.env.OWNER_PHONE;

  contact = normalizeContact(contact);

  const isOwner = contact === OWNER_CONTACT || contact === normalizeContact(OWNER_PHONE);
  const user = db.users.find(u => u.contact === contact || normalizeContact(u.contact) === contact);
  if (!opts.allowNewContact && !isOwner && !user) {
    throw new Error('Akun dengan kontak tersebut tidak ditemukan.');
  }
  if (opts.allowNewContact && (isOwner || user)) {
    throw new Error('No HP / Email ini sudah terdaftar. Silakan masuk atau pakai kontak lain.');
  }

  const isMail = isEmail(contact);
  const normalizedPhone = isMail ? null : normalizePhone(contact);
  if (isMail && contact.length > 254) {
    throw new Error('Format email tidak valid.');
  }
  if (!isMail && (!normalizedPhone || normalizedPhone.replace(/[^0-9]/g, '').length < 9)) {
    throw new Error('Nomor WhatsApp tidak valid. Gunakan format 08xxxxxxxxxx.');
  }

  const otp = generateOtp();
  const hash = await bcrypt.hash(otp, 10);
  const key = normalizeContact(contact);
  const purpose = opts.allowNewContact ? 'register' : 'forgot';
  const channel = isMail ? 'email' : 'whatsapp';

  // Simpan dulu OTP sebelum kirim, agar verify dapat menemukannya.
  db.otps[key] = {
    hash,
    expiresAt: Date.now() + OTP_TTL_MS,
    attempts: 0,
    createdAt: Date.now(),
    channel,
    purpose
  };
  write(db);
  console.log(`[OTP] disimpan untuk ${key} via ${channel} tujuan=${purpose}`);

  try {
    if (isMail) {
      await sendOtpEmail(contact, otp);
    } else {
      await sendOtpWhatsApp(normalizedPhone, otp);
    }
    console.log(`[OTP] pengiriman sukses untuk ${key}`);
    return { via: channel };
  } catch (err) {
    // rollback jika pengiriman gagal
    console.error(`[OTP] gagal kirim untuk ${key}:`, err.message || err);
    const db2 = read();
    delete db2.otps[key];
    write(db2);
    throw err;
  }
}

async function verifyOtp(contact, code, opts = {}) {
  const db = read();
  const key = normalizeContact(contact);
  console.log('[VERIFY] requested contact raw=', contact, ' key=', key);
  console.log('[VERIFY] current otp keys=', Object.keys(db.otps || {}).slice(0, 20));
  // Fallback: coba juga kunci mentah (kompatibel dengan OTP lama yg belum dinormalisasi)
  const rawKey = String(contact || '').trim().toLowerCase();
  const record = db.otps[key] || db.otps[rawKey];
  const usedKey = db.otps[key] ? key : rawKey;
  if (!record) throw new Error('Belum ada kode OTP yang diminta untuk kontak ini.');
  if (opts.purpose && record.purpose !== opts.purpose) {
    throw new Error('Kode OTP tidak valid untuk alur ini.');
  }

  if (Date.now() > record.expiresAt) {
    delete db.otps[usedKey];
    write(db);
    throw new Error('Kode OTP sudah kedaluwarsa. Silakan minta kode baru.');
  }
  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    delete db.otps[usedKey];
    write(db);
    throw new Error('Terlalu banyak percobaan salah. Silakan minta kode OTP baru.');
  }

  const match = await bcrypt.compare(code, record.hash);
  if (!match) {
    record.attempts += 1;
    write(db);
    throw new Error('Kode OTP salah.');
  }

  // OTP benar -> hapus OTP, buat reset token sekali pakai
  delete db.otps[usedKey];
  const resetToken = crypto.randomBytes(24).toString('hex');
  const resetContact = isEmail(key) ? rawKey : key;
  db.resetTokens[resetToken] = { contact: resetContact, expiresAt: Date.now() + RESET_TOKEN_TTL_MS };
  write(db);
  return resetToken;
}

function consumeResetToken(resetToken) {
  const db = read();
  const record = db.resetTokens[resetToken];
  if (!record) throw new Error('Token reset tidak valid. Ulangi proses lupa password dari awal.');
  if (Date.now() > record.expiresAt) {
    delete db.resetTokens[resetToken];
    write(db);
    throw new Error('Token reset sudah kedaluwarsa. Ulangi proses lupa password dari awal.');
  }
  delete db.resetTokens[resetToken];
  write(db);
  return record.contact;
}

module.exports = {
  requestOtp,
  verifyOtp,
  consumeResetToken,
  normalizeContact,
  isEmail
};
