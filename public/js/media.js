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
  let actx = null;        // Web Audio bağlamı
  let srcNode = null;     // mikrofon kaynağı
  let procNode = null;    // ScriptProcessor (ham örnek toplar)
  let pcm = [];           // Float32Array parçaları
  let pcmLen = 0;         // toplam örnek sayısı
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

  /* Toplanan PCM parçalarını tek WAV blob'una çevirir */
  function buildWavFromPcm(inRate) {
    if (pcmLen === 0) return null;
    const all = new Float32Array(pcmLen);
    let o = 0;
    for (let i = 0; i < pcm.length; i++) { all.set(pcm[i], o); o += pcm[i].length; }
    const samples = resample(all, inRate || WAV_RATE, WAV_RATE);
    const ab = encodeWav(samples, WAV_RATE);
    return new Blob([ab], { type: "audio/wav" });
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

    // --- paralel olarak ham PCM topla (WAV yedeği için) ---
    pcm = []; pcmLen = 0;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        actx = new AC();
        srcNode = actx.createMediaStreamSource(stream);
        procNode = actx.createScriptProcessor(4096, 1, 1);
        procNode.onaudioprocess = (ev) => {
          const ch = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(ch.length);
          copy.set(ch);
          pcm.push(copy);
          pcmLen += copy.length;
        };
        srcNode.connect(procNode);
        // bazı tarayıcılar çıkışa bağlanmadan çalıştırmıyor; sessiz gain ile bağla
        const sink = actx.createGain();
        sink.gain.value = 0;
        procNode.connect(sink);
        sink.connect(actx.destination);
      }
    } catch (e) { console.warn("[media] PCM toplama başlatılamadı:", e.message); }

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

        // PCM toplamayı durdur, örnekleme hızını al
        const inRate = actx ? actx.sampleRate : 0;
        if (procNode) { try { procNode.disconnect(); } catch (e) {} }
        if (srcNode) { try { srcNode.disconnect(); } catch (e) {} }
        if (actx) { try { actx.close(); } catch (e) {} }
        procNode = null; srcNode = null; actx = null;

        if (stream) stream.getTracks().forEach((t) => t.stop());
        rec = null;
        stream = null;

        // WAV'ı üret — Chrome'un WebM'i tarayıcılarda çalınamıyor, PCM her yerde çalar.
        let wavBlob = null;
        let wavErr = "";
        try { wavBlob = buildWavFromPcm(inRate); } catch (e) { wavErr = e.message || String(e); }
        pcm = []; pcmLen = 0;

        if (wavBlob && wavBlob.size > 44) {
          console.log("[media] WAV üretildi:", wavBlob.size, "bayt | kaynak örnekleme:", inRate, "Hz | WebM:", blob.size, "bayt");
          const dataUrl = await blobToDataURL(wavBlob);
          return resolve({
            dataUrl,
            name: "sesli-mesaj.wav",
            mime: "audio/wav",
            size: wavBlob.size,
            kind: "audio",
            duration: Math.round(dur),
          });
        }

        // WAV üretilemedi: bozuk WebM göndermek yerine açık hata ver.
        console.warn("[media] WAV üretilemedi:", wavErr || "PCM boş", "| WebM boyutu:", blob.size);
        const err = new Error(
          wavErr
            ? "Ses dosyası oluşturulamadı (" + wavErr + "). Tekrar dene."
            : "Ses kaydedilemedi — mikrofon ses vermiyor olabilir. Tekrar dene."
        );
        err.code = "AUDIO_ENCODE_FAILED";
        return resolve({ error: err });
      };
      rec.stop();
    });
  }

  function cancelRecording() {
    clearInterval(timerInt);
    timerInt = null;
    if (procNode) { try { procNode.disconnect(); } catch (e) {} }
    if (srcNode) { try { srcNode.disconnect(); } catch (e) {} }
    if (actx) { try { actx.close(); } catch (e) {} }
    procNode = null; srcNode = null; actx = null;
    pcm = []; pcmLen = 0;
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
