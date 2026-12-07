/* Guardado en la nube (Supabase).
   La app sigue trabajando sobre el almacenamiento del navegador; este archivo lo sincroniza con la tabla estado_app:
   - al abrir: trae lo guardado en la nube (y recarga la página una vez si había cambios);
   - al guardar: sube cada clave modificada (avance del mes, archivos importados, tarjetas esperadas).
   Sin /api/config (abierta como archivo local) la app funciona igual que antes, solo en este navegador. */
(function () {
  const PREF = "gastosTCprod:", LOCAL_ONLY = new Set([PREF + "mes"]);
  const PKEY = "cloudTC:pending", JUST = "cloudTC:justSynced";
  const ls = window.localStorage, _set = Storage.prototype.setItem, _del = Storage.prototype.removeItem;
  const sincroniza = k => typeof k === "string" && k.startsWith(PREF) && !LOCAL_ONLY.has(k);
  const pend = () => { try { return new Set(JSON.parse(ls.getItem(PKEY) || "[]")); } catch (e) { return new Set(); } };
  const setPend = s => _set.call(ls, PKEY, JSON.stringify([...s]));
  // huella de lo último sincronizado por clave: distingue un cambio hecho aquí de una copia vieja
  const BKEY = "cloudTC:base", hash = v => { let h = 5381; for (let i = 0; i < v.length; i++) h = (h * 33 ^ v.charCodeAt(i)) >>> 0; return h + ":" + v.length; };
  const getBase = () => { try { return JSON.parse(ls.getItem(BKEY) || "{}"); } catch (e) { return {}; } };
  const setBase = b => _set.call(ls, BKEY, JSON.stringify(b));

  const C = window.TC_CLOUD = {modo: "local", usuario: null, estado: "", sb: null, cfg: null};
  let listo = false, timer = null;

  // 1) cada escritura de la app queda marcada como pendiente de subir
  Storage.prototype.setItem = function (k, v) { const antes = this === ls ? this.getItem(k) : null; _set.call(this, k, v); if (this === ls && sincroniza(k) && antes !== String(v)) marcar(k); };
  Storage.prototype.removeItem = function (k) { const antes = this === ls ? this.getItem(k) : null; _del.call(this, k); if (this === ls && sincroniza(k) && antes !== null) marcar(k); };
  function marcar(k) { const s = pend(); s.add(k); setPend(s); if (listo) programar(); }
  function programar() { clearTimeout(timer); timer = setTimeout(subir, 700); }

  async function subir() {
    const s = pend(); if (!s.size || !C.sb) return;
    pintar("Guardando en la nube…");
    const up = [], del = [];
    for (const k of s) { const v = ls.getItem(k); v === null ? del.push(k) : up.push({clave: k, valor: v}); }
    try {
      if (up.length) { const {error} = await C.sb.from("estado_app").upsert(up, {onConflict: "clave"}); if (error) throw error; }
      if (del.length) { const {error} = await C.sb.from("estado_app").delete().in("clave", del); if (error) throw error; }
      // se quita de pendientes solo lo que no volvió a cambiar mientras se subía
      const r = pend(), b = getBase();
      up.forEach(x => { b[x.clave] = hash(x.valor); if (ls.getItem(x.clave) === x.valor) r.delete(x.clave); });
      del.forEach(k => { delete b[k]; if (ls.getItem(k) === null) r.delete(k); });
      setPend(r); setBase(b);
      pintar("Guardado en la nube " + new Date().toLocaleTimeString("es-CL"));
      if (pend().size) programar();
    } catch (e) { pintar("No se pudo guardar en la nube: " + (e.message || e), true); }
  }

  // 2) al abrir: subir lo pendiente, traer lo de la nube y recargar si cambió algo
  async function bajar() {
    if (sessionStorage.getItem(JUST)) { sessionStorage.removeItem(JUST); return; }
    const {data, error} = await C.sb.from("estado_app").select("clave, valor");
    if (error) throw error;
    const remotas = new Map(data.map(r => [r.clave, r.valor])), p = pend(), b = getBase();
    let cambio = false;
    for (const [k, v] of remotas) {
      const loc = ls.getItem(k);
      if (loc === v) { p.delete(k); b[k] = hash(v); continue; }
      // gana lo de este navegador solo si se editó aquí después de la última sincronización
      if (p.has(k) && b[k] !== undefined && hash(loc ?? "") !== b[k]) continue;
      _set.call(ls, k, v); p.delete(k); b[k] = hash(v); cambio = true;
    }
    setBase(b);
    // lo que solo existe en este navegador (por ejemplo, avance previo a la nube) se sube
    for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (sincroniza(k) && !remotas.has(k)) p.add(k); }
    setPend(p); if (p.size) await subir();
    if (cambio) { sessionStorage.setItem(JUST, "1"); location.reload(); }
  }

  // 3) arranque: configuración (Vercel) → sesión → sincronización
  async function iniciar() {
    if (location.protocol === "file:") return;
    let cfg = null;
    try { const r = await fetch("/api/config", {cache: "no-store"}); if (r.ok) cfg = await r.json(); } catch (e) {}
    if (!cfg || !cfg.url || !cfg.anonKey) return;
    if (!window.supabase) { await new Promise((ok, mal) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"; s.onload = ok; s.onerror = mal; document.head.appendChild(s); }); }
    C.modo = "nube"; C.cfg = cfg;
    C.sb = window.supabase.createClient(cfg.url, cfg.anonKey);
    const {data: {session}} = await C.sb.auth.getSession();
    if (!session) return login();
    C.usuario = session.user.email;
    const {data: aut} = await C.sb.from("usuarios_autorizados").select("email").limit(1);
    if (!aut || !aut.length) return login("Tu correo " + C.usuario + " no está autorizado. Pide que lo agreguen en Supabase (tabla usuarios_autorizados).", true);
    listo = true; pintar("Conectado a la nube");
    try { await bajar(); } catch (e) { pintar("No se pudo leer la nube: " + (e.message || e), true); }
  }

  // ---------- interfaz ----------
  const css = `#tcLogin{position:fixed;inset:0;z-index:9999;background:rgba(23,37,84,.55);display:flex;align-items:center;justify-content:center;font-family:Montserrat,system-ui,sans-serif}
  #tcLogin form{background:#fff;border-radius:16px;padding:28px 30px;width:360px;box-shadow:0 20px 50px rgba(0,0,0,.25)}
  #tcLogin h2{margin:0 0 4px;font-size:18px;color:#111827} #tcLogin p{margin:0 0 16px;font-size:13px;color:#6b7280}
  #tcLogin label{display:block;font:500 12px Inter,system-ui,sans-serif;color:#374151;margin:10px 0 4px}
  #tcLogin input{width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #d1d5db;border-radius:8px;font-size:14px}
  #tcLogin button{margin-top:16px;width:100%;padding:10px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font:600 14px Inter,system-ui,sans-serif;cursor:pointer}
  #tcLogin .err{color:#b91c1c;font-size:12px;margin-top:10px;min-height:16px}
  #tcCloud{font-size:11px;color:rgba(255,255,255,.75);margin:0 0 8px;line-height:1.4} #tcCloud.err{color:#fca5a5}
  #tcCloud button{background:none;border:0;padding:0;color:#bfdbfe;text-decoration:underline;cursor:pointer;font-size:11px}`;
  function dom(fn) { document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", fn) : fn(); }
  function pintar(txt, err) {
    C.estado = txt;
    dom(() => {
      let e = document.getElementById("tcCloud");
      const foot = document.querySelector("nav .foot"); if (!foot) return;
      if (!e) { e = document.createElement("div"); e.id = "tcCloud"; foot.prepend(e); const sv = document.getElementById("saved"); if (sv) sv.style.display = "none"; }
      e.className = err ? "err" : "";
      e.innerHTML = `${txt}${C.usuario ? `<br>${C.usuario} · <button id="tcSalir">Cerrar sesión</button>` : ""}`;
      const b = document.getElementById("tcSalir"); if (b) b.onclick = async () => { await C.sb.auth.signOut(); location.reload(); };
    });
  }
  function login(msg, esError) {
    dom(() => {
      if (!document.getElementById("tcLoginCss")) { const st = document.createElement("style"); st.id = "tcLoginCss"; st.textContent = css; document.head.appendChild(st); }
      let o = document.getElementById("tcLogin"); if (o) o.remove();
      o = document.createElement("div"); o.id = "tcLogin"; document.body.appendChild(o);
      // portada con botón → minijuego de flechas → formulario real de Supabase
      if (!esError && window.TC_JUEGO) {
        o.innerHTML = `<form class="tcPortada"><h2>Gastos con tarjeta</h2><p>Conciliación de gastos con tarjeta de crédito · SII Group.</p>
          <button type="button" id="tcIniciar">Iniciar sesión</button></form>`;
        o.querySelector("#tcIniciar").onclick = () => {
          const f = o.querySelector("form"); f.style.width = "auto";
          window.TC_JUEGO(f, () => formulario(o, msg, esError));
        };
        return;
      }
      formulario(o, msg, esError);
    });
  }
  function formulario(o, msg, esError) {
    {
      o.innerHTML = `<form><h2>Gastos con tarjeta</h2><p>Ingresa con tu usuario de SII Group.</p>
        <label for="tcMail">Correo</label><input id="tcMail" type="email" autocomplete="username" required>
        <label for="tcPass">Contraseña</label><input id="tcPass" type="password" autocomplete="current-password" required>
        <button type="submit">Ingresar</button><div class="err">${esError ? msg : ""}</div></form>`;
      const f = o.querySelector("form"), er = o.querySelector(".err");
      f.tcMail.focus();
      if (esError && C.sb) { C.sb.auth.signOut(); }
      f.onsubmit = async ev => {
        ev.preventDefault(); er.textContent = "Ingresando…";
        const {error} = await C.sb.auth.signInWithPassword({email: f.tcMail.value.trim(), password: f.tcPass.value});
        if (error) { er.textContent = "No se pudo ingresar: " + error.message; return; }
        location.reload();
      };
    }
  }
  window.addEventListener("pagehide", () => { if (pend().size && listo) subir(); });
  dom(() => { const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); });
  iniciar().catch(e => pintar("Sin conexión con la nube: " + (e.message || e), true));
})();
