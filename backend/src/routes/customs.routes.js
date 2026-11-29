const express = require('express');
const { read, write } = require('../db');
const { authMiddleware } = require('../auth');
const { renderTemplate, sanitizeDisplaySlug } = require('../render');

const router = express.Router();
const RESERVED_SLUGS = new Set(['api', 'health', 'videos', 'uploads', 'index', 'favicon']);

function getUser(db, contact) {
  return db.users.find(u => u.contact === contact);
}

router.get('/', authMiddleware, (req, res) => {
  const db = read();
  const user = getUser(db, req.authContact);
  if (!user) return res.status(404).json({ error: 'User tidak ditemukan.' });
  res.json({ ok: true, customList: user.customList || [] });
});

router.post('/', authMiddleware, (req, res) => {
  const db = read();
  const user = getUser(db, req.authContact);
  if (!user) return res.status(404).json({ error: 'User tidak ditemukan.' });

  const isOwner = user.contact === process.env.OWNER_CONTACT;
  if (!user.isPremium && !isOwner) {
    return res.status(403).json({ error: 'Simpan kustomisasi khusus akun Premium (60 Hari).' });
  }

  const { index, templateId, projectTitle, fieldValues, rawCode, customizableFields } = req.body;
  const tplFields = customizableFields || ((db.publicTemplates.find(t => t.id == templateId) || {}).customizableFields) || {};
  if (!user.customList) user.customList = [];

  let savedIndex;
  const hasIndex = index !== undefined && index !== null && index !== '' && Number.isInteger(Number(index)) && user.customList[Number(index)];
  if (!hasIndex) {
    user.customList.push({
      templateId,
      projectTitle,
      fieldValues,
      rawCode,
      customizableFields: tplFields,
      shareSlug: null
    });
    savedIndex = user.customList.length - 1;
  } else {
    const idx = Number(index);
    const existing = user.customList[idx] || {};
    user.customList[idx] = {
      ...existing,
      templateId,
      projectTitle,
      fieldValues,
      rawCode,
      customizableFields: Object.keys(tplFields).length ? tplFields : (existing.customizableFields || {})
    };
    savedIndex = idx;
  }
  write(db);
  res.json({ ok: true, index: savedIndex, message: 'Kustomisasi berhasil disimpan.' });
});

router.delete('/:index', authMiddleware, (req, res) => {
  const db = read();
  const user = getUser(db, req.authContact);
  if (!user) return res.status(404).json({ error: 'User tidak ditemukan.' });
  const idx = Number(req.params.index);
  if (!user.customList || !user.customList[idx]) return res.status(404).json({ error: 'Data tidak ditemukan.' });
  const removed = user.customList[idx];
  if (removed && removed.shareSlug && db.sharePages) {
    const key = removed.shareSlug.toLowerCase();
    if (db.sharePages[key] && db.sharePages[key].owner === user.contact) {
      delete db.sharePages[key];
    }
  }
  user.customList.splice(idx, 1);
  write(db);
  res.json({ ok: true });
});

// ================= SHARE LINK DENGAN NAMA PILIHAN USER =================
// User mengetik nama link sendiri (mis. "Buatkamu"), sistem menyimpan
// halaman hasil JADI di db.sharePages. Link tampil sebagai html://Buatkamu
// dan juga dapat diakses via web URL /Buatkamu (view-only, tanpa kode).
router.post('/share', authMiddleware, (req, res) => {
  const db = read();
  const user = getUser(db, req.authContact);
  if (!user) return res.status(404).json({ error: 'User tidak ditemukan.' });

  const isOwner = user.contact === process.env.OWNER_CONTACT;
  if (!user.isPremium && !isOwner) {
    return res.status(403).json({ error: 'Buat link share khusus akun Premium.' });
  }

  const { index, slug } = req.body;
  const item = user.customList && user.customList[Number(index)];
  if (!item) return res.status(404).json({ error: 'Kustomisasi tidak ditemukan. Simpan dulu!' });

  const displaySlug = sanitizeDisplaySlug(slug);
  const clean = displaySlug.toLowerCase();
  if (!displaySlug || RESERVED_SLUGS.has(clean)) {
    return res.status(400).json({ error: 'Nama link tidak valid atau sudah dipakai sistem. Contoh: Buatkamu' });
  }

  // Cek slug sudah dipakai user lain / halaman lain?
  db.sharePages = db.sharePages || {};
  const owner = db.sharePages[clean];
  if (owner && owner.owner !== user.contact) {
    return res.status(409).json({ error: 'Nama link "' + displaySlug + '" sudah dipakai orang lain. Coba nama lain.' });
  }

  // Render halaman JADI di server (view-only, tidak bisa diedit)
  const tplFields = item.customizableFields && Object.keys(item.customizableFields).length
    ? item.customizableFields
    : ((db.publicTemplates.find(t => t.id == item.templateId) || {}).customizableFields || {});
  const finalHtml = renderTemplate(item.rawCode, item.fieldValues, tplFields);

  db.sharePages[clean] = {
    owner: user.contact,
    displaySlug,
    html: finalHtml,
    createdAt: Date.now()
  };
  item.shareSlug = displaySlug;
  write(db);

  const shortLink = 'html://' + displaySlug;
  const webLink = (req.headers['x-forwarded-proto'] || req.protocol) + '://' + (req.headers['x-forwarded-host'] || req.get('host')) + '/' + displaySlug;
  res.json({
    ok: true,
    slug: clean,
    displaySlug,
    shortLink,
    webLink,
    link: shortLink,
    message: 'Kustomisasi disimpan & link unik berhasil dibuat!'
  });
});

module.exports = router;
