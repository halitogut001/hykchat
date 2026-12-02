/* public/js/events.js — SSE canlı akış: mesaj, yazıyor, okundu, presence, RTC */
const Live = (() => {
  let es = null;
  let retry = 0;
  const handlers = {};

  function on(evt, fn) {
    (handlers[evt] = handlers[evt] || []).push(fn);
    return () => { handlers[evt] = (handlers[evt] || []).filter((f) => f !== fn); };
  }
  function emit(evt, data) {
    (handlers[evt] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error("handler", evt, e); } });
    (handlers["*"] || []).forEach((fn) => { try { fn(evt, data); } catch (e) {} });
  }

  function connect() {
    if (es) es.close();
    const tok = API.getToken();
    if (!tok) return;
    es = new EventSource("/api/events?t=" + encodeURIComponent(tok));

    es.addEventListener("ready", () => { retry = 0; emit("ready", {}); emit("online", { online: true }); });
    es.addEventListener("message", (e) => emit("message", JSON.parse(e.data)));
    es.addEventListener("message:update", (e) => emit("message:update", JSON.parse(e.data)));
    es.addEventListener("typing", (e) => emit("typing", JSON.parse(e.data)));
    es.addEventListener("read", (e) => emit("read", JSON.parse(e.data)));
    es.addEventListener("presence", (e) => emit("presence", JSON.parse(e.data)));
    es.addEventListener("chat:new", (e) => emit("chat:new", JSON.parse(e.data)));
    es.addEventListener("chat:update", (e) => emit("chat:update", JSON.parse(e.data)));
    es.addEventListener("unread", (e) => emit("unread", JSON.parse(e.data)));
    es.addEventListener("mention", (e) => emit("mention", JSON.parse(e.data)));
    es.addEventListener("rtc", (e) => emit("rtc", JSON.parse(e.data)));

    es.onerror = () => {
      emit("online", { online: false });
      es.close();
      retry = Math.min(retry + 1, 8);
      setTimeout(connect, 1000 * retry);
    };
  }

  function disconnect() {
    if (es) { es.close(); es = null; }
  }

  return { connect, disconnect, on, emit, isOpen: () => !!es && es.readyState === 1 };
})();
