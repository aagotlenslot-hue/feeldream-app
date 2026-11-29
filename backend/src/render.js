// Mesin render sisi server: sama persis logikanya dengan renderHtmlInSandbox
// di frontend. Dipakai untuk membuat halaman share link (slug) yang sudah
// JADI, sehingga orang yang membuka link langsung melihat hasilnya
// (view-only, tanpa kode, tidak bisa diedit).
function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function jsEscape(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

function renderTemplate(rawCode, fieldValues, fieldsMeta) {
  let finalHtml = String(rawCode ?? '');
  if (fieldsMeta && fieldValues) {
    // Tahap 1: literal string di coding JS (contoh: var x = "teks lama")
    for (const key in fieldsMeta) {
      const meta = fieldsMeta[key];
      const newVal = fieldValues[key];
      if (newVal === undefined || newVal === null) continue;
      if (meta.literal) {
        const newLiteral = '"' + jsEscape(newVal) + '"';
        finalHtml = finalHtml.split(meta.literal).join(newLiteral);
      }
    }
    // Tahap 2: teks statis di HTML — terpanjang dulu agar tidak saling merusak
    const staticRepl = [];
    for (const key in fieldsMeta) {
      const meta = fieldsMeta[key];
      const newVal = fieldValues[key];
      if (newVal === undefined || newVal === null) continue;
      if (!meta.literal && meta.value) staticRepl.push({ value: meta.value, meta, newVal });
    }
    staticRepl.sort((a, b) => b.value.length - a.value.length);
    for (const r of staticRepl) {
      if (!finalHtml.includes(r.value)) continue;
      const safeNew = r.meta.htmlText ? String(r.newVal) : escapeHtml(r.newVal);
      finalHtml = finalHtml.split(r.value).join(safeNew);
    }
  }
  // Placeholder gaya {{nama}}
  if (fieldValues) {
    for (const key in fieldValues) {
      const safeValue = escapeHtml(fieldValues[key]);
      const regex = new RegExp('\\{\\{' + key + '\\}\\}', 'g');
      finalHtml = finalHtml.replace(regex, safeValue);
    }
  }
  return finalHtml;
}

// Rapikan nama link yang diketik user dengan mempertahankan huruf besar/kecil
// "Buatkamu" -> "Buatkamu", "html://Buatkamu.html" -> "Buatkamu"
function sanitizeDisplaySlug(input) {
  return String(input ?? '')
    .trim()
    .replace(/^html:\/\//i, '')
    .replace(/\.html?$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 50);
}

// Versi lowercase untuk kunci pencarian unik (case-insensitive)
function sanitizeSlug(input) {
  return sanitizeDisplaySlug(input).toLowerCase();
}

module.exports = { renderTemplate, sanitizeSlug, sanitizeDisplaySlug, escapeHtml, jsEscape };
