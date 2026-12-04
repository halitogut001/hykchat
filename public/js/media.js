/* public/js/media.js — görsel/video sıkıştırma, ses kaydı, dosya yükleme */
const Media = (() => {
  /* ---- görsel sıkıştır → dataURL (max 1600px, jpeg 0.82) ---- */
  function compressImage(file, maxDim, quality) {
    maxDim = maxDim || 1600;
    quality = quality || 0.82;
    return new Promise((resolve, reject) => {
      if (file.type === "image/gif") return readAsDataURL(file).then(resolve).catch(reject);
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        let { width: w, height: h } = img;
        if (w > maxDim || h > maxDim) {
          const r = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * r);
          h = Math.round(h * r);
        }
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL("image/jpeg", quality);
        // PNG şeffaflığı varsa ve küçükse png bırak
        resolve(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Görsel okunamadı.")); };
      img.src = url;
    });
  }

  /* ---- video: boyut sınırı + ilk kare önizleme ---- */
  function videoThumb(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.src = url;
      v.onloadeddata = () => {
        try {
          v.currentTime = Math.min(1, (v.duration || 2) / 3);
        } catch (e) {}
      };
      v.onseeked = () => {
        const c = document.createElement("canvas");
        const scale = Math.min(1, 480 / (v.videoWidth || 480));
        c.width = (v.videoWidth || 480) * scale;
        c.height = (v.videoHeight || 270) * scale;
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve({ thumb: c.toDataURL("image/jpeg", 0.7), duration: v.duration || 0 });
      };
      v.onerror = () => { URL.revokeObjectURL(url); resolve({ thumb: null, duration: 0 }); };
      setTimeout(() => resolve({ thumb: null, duration: 0 }), 6000);
    });
  }

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(new Error("Dosya okunamadı."));
      fr.readAsDataURL(file);
    });
  }

  /* ---- dosyayı dataURL'e çevir (max 10MB) ---- */
  async function toDataURL(file, limitMB) {
    const lim = (limitMB || 10) * 1024 * 1024;
    if (file.size > lim) throw new Error(`Dosya çok büyük (${UI.bytes(file.size)}). En fazla ${limitMB || 10} MB.`);
    return readAsDataURL(file);
  }

  /* ---- hazırla: { dataUrl, name, mime, size } ---- */
  async function prepare(file) {
    const type = file.type || "";
    if (type.startsWith("image/")) {
      const dataUrl = await compressImage(file);
      const approx = Math.round((dataUrl.length * 3) / 4);
      if (approx > 10 * 1024 * 1024) throw new Error("Görsel sıkıştırıldı ama hâlâ çok büyük.");
      return { dataUrl, name: file.name, mime: "image/jpeg", size: approx, kind: "image" };
    }
    if (type.startsWith("video/")) {
      const dataUrl = await toDataURL(file, 10);
      const meta = await videoThumb(file);
      return { dataUrl, name: file.name, mime: type, size: file.size, kind: "video", thumb: meta.thumb, duration: meta.duration };
    }
    if (type.startsWith("audio/")) {
      const dataUrl = await toDataURL(file, 10);
      return { dataUrl, name: file.name, mime: type, size: file.size, kind: "audio" };
    }
    const dataUrl = await toDataURL(file, 10);
    return { dataUrl, name: file.name, mime: type || "application/octet-stream", size: file.size, kind: "file" };
  }

  /* ================= ses kaydı ================= */
  let rec = null;
  let chunks = [];
  let stream = null;
  let startedAt = 0;
  let timerInt = null;
  // --- WAV için ham ses toplama (tarayıcı WebM'i çalamıyor, PCM her yerde çalar) ---
  const WAV_RATE = 22050; // 22.05 kHz mono 16-bit ≈ 44 KB/sn

  /* Float32 örnekleri 16-bit PCM WAV'a paketler */
  function encodeWav(samples, sampleRate) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const str = (off, t) => { for (let i = 0; i < t.length; i++) v.setUint8(off + i, t.charCodeAt(i)); };
    str(0, "RIFF");
    v.setUint32(4, 36 + samples.length * 2, true);
    str(8, "WAVE");
    str(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);                    // PCM
    v.setUint16(22, 1, true);                    // mono
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true);       // byteRate
    v.setUint16(32, 2, true);                    // blockAlign
    v.setUint16(34, 16, true);                   // 16-bit
    str(36, "data");
    v.setUint32(40, samples.length * 2, true);
    let off = 44;
    for (let i = 0; i < samples.length; i++) {
      let x = samples[i];
      if (x > 1) x = 1; else if (x < -1) x = -1;
      v.setInt16(off, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      off += 2;
    }
    return buf;
  }

  /* Basit doğrusal yeniden örnekleme: inRate -> outRate */
  function resample(input, inRate, outRate) {
    if (inRate === outRate) return input;
    const ratio = inRate / outRate;
    const outLen = Math.floor(input.length / ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, input.length - 1);
      const frac = pos - i0;
      out[i] = input[i0] * (1 - frac) + input[i1] * frac;
    }
    return out;
  }


  function bestMime() {
    const opts = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
    for (const m of opts) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
    return "";
  }

  async function startRecording(onTick) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Tarayıcı mikrofonu desteklemiyor. Siteyi https:// üzerinden açmalısın.");
    }
    if (!window.MediaRecorder) throw new Error("Bu tarayıcı ses kaydını desteklemiyor.");
    try {
      // autoGainControl: zayıf mikrofonları otomatik yükseltir (dizüstü mikrofonları için şart)
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      if (e.name === "NotAllowedError" || e.name === "SecurityError") {
        throw new Error("Mikrofon izni verilmedi. Adres çubuğundaki kilit simgesinden izin ver.");
      }
      if (e.name === "NotFoundError") throw new Error("Mikrofon bulunamadı.");
      if (e.name === "NotReadableError") throw new Error("Mikrofon başka bir uygulama tarafından kullanılıyor.");
      throw new Error("Mikrofona erişilemedi: " + (e.message || e.name));
    }
    const mime = bestMime();
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.start(250);
    // Not: ScriptProcessor kaldırıldı — Bluetooth/Chrome'da sessiz veri üretiyordu.
    // WAV artık kayıt bittikten sonra MediaRecorder'ın WebM'inden üretiliyor.
    startedAt = Date.now();
    if (onTick) timerInt = setInterval(() => onTick((Date.now() - startedAt) / 1000), 200);
    return true;
  }

  function stopRecording() {
    return new Promise((resolve) => {
      if (!rec) return resolve(null);
      clearInterval(timerInt);
      timerInt = null;
      rec.onstop = async () => {
        const dur = (Date.now() - startedAt) / 1000;
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });

        if (stream) stream.getTracks().forEach((t) => t.stop());
        rec = null;
        stream = null;

        if (!blob.size) {
          const err = new Error("Kayıt boş — mikrofon ses vermedi. Tekrar dene.");
          err.code = "AUDIO_EMPTY";
          return resolve({ error: err });
        }

        // MediaRecorder'ın WebM'ini çöz → Float32 PCM → WAV
        // (ScriptProcessor sessiz veri üretiyordu; MediaRecorder sesi alıyor — kanıtlı)
        let pcmData = null;
        let decodeErr = "";
        try {
          const ab = await blob.arrayBuffer();
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) throw new Error("AudioContext yok");
          const dctx = new AC();
          const audioBuf = await dctx.decodeAudioData(ab.slice(0));
          const ch0 = audioBuf.getChannelData(0);
          // stereo ise iki kanalı ortala
          if (audioBuf.numberOfChannels > 1) {
            const ch1 = audioBuf.getChannelData(1);
            const mixed = new Float32Array(ch0.length);
            for (let i = 0; i < ch0.length; i++) mixed[i] = (ch0[i] + ch1[i]) / 2;
            pcmData = mixed;
          } else {
            pcmData = ch0;
          }
          const srcRate = audioBuf.sampleRate;
          try { dctx.close(); } catch (e) {}

          // --- RMS ölç: gerçekten ses var mı? ---
          let sum = 0, peak = 0;
          for (let i = 0; i < pcmData.length; i++) {
            const x = pcmData[i];
            sum += x * x;
            if (Math.abs(x) > peak) peak = Math.abs(x);
          }
          const rms = Math.sqrt(sum / (pcmData.length || 1));
          const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity;

          const samples = resample(pcmData, srcRate, WAV_RATE);
          const ab2 = encodeWav(samples, WAV_RATE);
          const wavBlob = new Blob([ab2], { type: "audio/wav" });

          console.log(
            "[media] WAV üretildi:", wavBlob.size, "bayt | RMS:", rmsDb.toFixed(1), "dB | kaynak:",
            srcRate, "Hz ->", WAV_RATE, "Hz | süre:", dur.toFixed(2), "sn | WebM:", blob.size, "bayt"
          );

          if (rmsDb < -50) {
            const err = new Error("Ses algılanmadı — mikrofon sessiz kaydediyor. Mikrofonunu kontrol et ve tekrar dene.");
            err.code = "AUDIO_SILENT";
            return resolve({ error: err });
          }

          const dataUrl = await blobToDataURL(wavBlob);
          return resolve({
            dataUrl,
            name: "sesli-mesaj.wav",
            mime: "audio/wav",
            size: wavBlob.size,
            kind: "audio",
            duration: Math.round(dur),
          });
        } catch (e) {
          decodeErr = e.message || String(e);
          console.warn("[media] WebM çözülemedi:", decodeErr, "| WebM boyutu:", blob.size);
        }

        // Son çare: WebM'i olduğu gibi gönder (arkadaşın duyabiliyor)
        console.warn("[media] WAV üretilemedi, WebM gönderiliyor. Sebep:", decodeErr);
        const dataUrl = await blobToDataURL(blob);
        const ext = (blob.type.split("/")[1] || "webm").split(";")[0];
        resolve({ dataUrl, name: "sesli-mesaj." + ext, mime: blob.type, size: blob.size, kind: "audio", duration: Math.round(dur) });
      };
      rec.stop();
    });
  }

  function cancelRecording() {
    clearInterval(timerInt);
    timerInt = null;

    if (rec) { try { rec.stop(); } catch (e) {} rec = null; }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    chunks = [];
  }

  function blobToDataURL(blob) {
    return new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.readAsDataURL(blob);
    });
  }

  /* ---- konum ---- */
  function locate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("Tarayıcı konumu desteklemiyor."));
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy) }),
        (err) => reject(new Error(err.code === 1 ? "Konum izni verilmedi." : "Konum alınamadı.")),
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
  }

  return { compressImage, videoThumb, toDataURL, prepare, readAsDataURL, blobToDataURL, startRecording, stopRecording, cancelRecording, locate };
})();
