// lib/nlp.cjs — sohbet özeti (tamamen yerel, dış servis yok)
const STOP = new Set([
  "ve", "bir", "bu", "şu", "o", "için", "ile", "çok", "daha", "ama", "değil", "var", "yok", "ki", "gibi", "kadar", "sonra", "önce", "şey", "da", "de", "mi", "mı", "mu", "mü", "ben", "sen", "biz", "siz", "onlar", "her", "hem", "ya", "veya", "ancak", "çünkü", "eğer", "ise",
  "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "to", "of", "in", "on", "for", "with", "as", "at", "by", "it", "this", "that", "be", "not", "from",
]);

function splitSentences(text) {
  return String(text || "")
    .split(/\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0)
    .reduce((acc, line) => {
      // her satır kendi başına bir birim (sohbet özetinde mesaj = cümle)
      const parts = line.split(/(?<=[.!?…])\s+/).map((x) => x.trim()).filter(Boolean);
      return acc.concat(parts.length ? parts : [line]);
    }, [])
    .filter((s) => s.length > 3);
}

function summarize(text, maxSentences) {
  const clean = String(text || "").trim();
  if (!clean) throw new Error("Özetlenecek metin yok.");
  const sents = splitSentences(clean);
  const max = Math.max(1, Math.min(maxSentences || 3, 6));
  if (sents.length <= max) return { summary: clean, sentences: sents.length, kept: sents.length, method: "hepsi" };

  // kelime frekansı
  const freq = {};
  clean.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).forEach((w) => {
    if (w.length < 3 || STOP.has(w)) return;
    freq[w] = (freq[w] || 0) + 1;
  });

  const scored = sents.map((s, i) => {
    const words = s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    let score = 0;
    words.forEach((w) => { if (freq[w]) score += freq[w]; });
    score = score / Math.sqrt(words.length || 1);
    // ilk cümlelere hafif üstünlük
    if (i === 0) score *= 1.35;
    else if (i < 3) score *= 1.12;
    // sayı içeren cümleler bilgi taşır
    if (/\d/.test(s)) score *= 1.1;
    return { s, i, score };
  });

  const top = scored.slice().sort((a, b) => b.score - a.score).slice(0, max).sort((a, b) => a.i - b.i);
  return {
    summary: top.map((x) => x.s).join(" "),
    sentences: sents.length,
    kept: top.length,
    method: "cümle puanlama",
  };
}

module.exports = { summarize };
