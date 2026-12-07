/* Minijuego previo al login: 5 flechas, 4 segundos, muy difícil.
   Teclas: Q ↖ · E ↗ · S centro · Z ↙ · C ↘. Es solo un juego: no reemplaza el login ni da acceso. */
(function () {
  const CARRILES = [
    {tecla: "z", rot: 225, nombre: "abajo izq.", color: "#2563eb"},
    {tecla: "q", rot: 315, nombre: "arriba izq.", color: "#db2777"},
    {tecla: "s", rot: null, nombre: "centro", color: "#f59e0b"},
    {tecla: "e", rot: 45, nombre: "arriba der.", color: "#db2777"},
    {tecla: "c", rot: 135, nombre: "abajo der.", color: "#2563eb"},
  ];
  const DURACION = 4000, VIAJE = 520, PREVIO = 900, ANCHO = 62, ALTO = 380, META = 34;
  const VENTANA = {perfecto: 35, bien: 70};   // ms: ventanas estrechas a propósito

  const css = `.tcj{width:${ANCHO * 5 + 40}px;font-family:Montserrat,system-ui,sans-serif;color:#111827}
  .tcj h2{margin:0 0 4px;font-size:18px}.tcj p{margin:0 0 10px;font-size:12px;color:#6b7280}
  .tcj .pista{position:relative;height:${ALTO}px;margin:0 auto;width:${ANCHO * 5}px;background:#0b1530;border-radius:14px;overflow:hidden}
  .tcj .carril{position:absolute;top:0;bottom:0;width:${ANCHO}px;border-left:1px solid rgba(255,255,255,.06)}
  .tcj .meta,.tcj .nota{position:absolute;width:${ANCHO - 12}px;height:${ANCHO - 12}px;margin-left:6px;border-radius:12px;display:flex;align-items:center;justify-content:center}
  .tcj .meta{top:${META}px;border:2px solid rgba(255,255,255,.35);box-sizing:border-box;transition:transform .06s,background .06s}
  .tcj .meta.on{transform:scale(.88);background:rgba(255,255,255,.25)}
  .tcj .nota{top:0;box-shadow:0 0 12px rgba(255,255,255,.25)}
  .tcj svg{width:60%;height:60%}
  .tcj .juicio{position:absolute;left:0;right:0;top:${META + ANCHO + 14}px;text-align:center;font:700 22px Inter,system-ui,sans-serif;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.6);pointer-events:none}
  .tcj .barra{height:4px;background:#e5e7eb;border-radius:9999px;margin:10px auto 0;width:${ANCHO * 5}px;overflow:hidden}.tcj .barra i{display:block;height:100%;background:#1d4ed8;width:0}
  .tcj .teclas{display:grid;grid-template-columns:repeat(3,38px);gap:4px;justify-content:center;margin:8px 0 12px}
  .tcj .teclas b{height:34px;border-radius:8px;background:#f3f4f6;border:1px solid #d1d5db;display:flex;align-items:center;justify-content:center;font:700 13px Inter,system-ui,sans-serif}
  .tcj .teclas b.v{visibility:hidden}
  .tcj .res{text-align:center;padding:8px 0}.tcj .res .n{font-size:34px;font-weight:700;color:#1d4ed8}
  .tcj button{margin-top:12px;width:100%;padding:10px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font:600 14px Inter,system-ui,sans-serif;cursor:pointer}`;

  const flecha = (rot, color) => rot === null
    ? `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="${color}" stroke="#fff" stroke-width="2"/></svg>`
    : `<svg viewBox="0 0 20 20" style="transform:rotate(${rot}deg)"><path d="M10 2 L18 11 H13 V18 H7 V11 H2 Z" fill="${color}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

  // secuencia: notas muy seguidas, saltos entre esquinas opuestas y acordes de 2 y 3 flechas
  function secuencia() {
    const n = [], paso = 95;
    let t = 0, prev = 2;
    while (t < DURACION - 150) {
      const r = Math.random();
      const lados = r < 0.18 ? 3 : r < 0.5 ? 2 : 1;
      const set = new Set();
      while (set.size < lados) { let c = Math.floor(Math.random() * 5); if (lados === 1 && Math.random() < .7) c = (prev + 2 + Math.floor(Math.random() * 2)) % 5; set.add(c); }
      set.forEach(c => n.push({t, c, hecho: false}));
      prev = [...set][0];
      t += paso * (Math.random() < .25 ? .5 : 1) + Math.random() * 40;
    }
    return n;
  }

  window.TC_JUEGO = function (cont, fin) {
    if (!document.getElementById("tcjCss")) { const st = document.createElement("style"); st.id = "tcjCss"; st.textContent = css; document.head.appendChild(st); }
    const notas = secuencia();
    cont.innerHTML = `<div class="tcj"><h2>Antes de entrar…</h2><p>Pulsa cada flecha cuando llegue a su casilla de arriba. Son 4 segundos. Suerte.</p>
      <div class="teclas"><b>Q</b><b class="v"></b><b>E</b><b class="v"></b><b>S</b><b class="v"></b><b>Z</b><b class="v"></b><b>C</b></div>
      <div class="pista">${CARRILES.map((k, i) => `<div class="carril" style="left:${i * ANCHO}px"><div class="meta" data-m="${i}">${flecha(k.rot, "rgba(255,255,255,.35)")}</div></div>`).join("")}<div class="juicio"></div></div>
      <div class="barra"><i></i></div></div>`;
    const pista = cont.querySelector(".pista"), juicio = cont.querySelector(".juicio"), barra = cont.querySelector(".barra i");
    const metas = [...cont.querySelectorAll(".meta")];
    notas.forEach(n => { n.el = document.createElement("div"); n.el.className = "nota"; n.el.style.left = (n.c * ANCHO) + "px"; n.el.style.background = CARRILES[n.c].color + "33";
      n.el.innerHTML = flecha(CARRILES[n.c].rot, CARRILES[n.c].color); n.el.style.transform = `translateY(${ALTO}px)`; pista.appendChild(n.el); });
    const puntos = {perfecto: 0, bien: 0, fallo: 0};
    let t0 = 0, raf = 0, combo = 0, mejor = 0, termino = false;
    const marcar = (txt, color) => { juicio.textContent = txt; juicio.style.color = color; };

    function tecla(ev) {
      const k = (ev.key || "").toLowerCase(), c = CARRILES.findIndex(x => x.tecla === k);
      if (c < 0 || ev.repeat || !t0) return;
      ev.preventDefault();
      metas[c].classList.add("on"); setTimeout(() => metas[c].classList.remove("on"), 70);
      const ahora = performance.now() - t0 - PREVIO;
      const n = notas.filter(x => !x.hecho && x.c === c).sort((a, b) => Math.abs(a.t - ahora) - Math.abs(b.t - ahora))[0];
      if (!n || Math.abs(n.t - ahora) > VENTANA.bien * 1.6) return;
      const d = Math.abs(n.t - ahora); n.hecho = true; n.el.remove();
      if (d <= VENTANA.perfecto) { puntos.perfecto++; combo++; marcar("PERFECTO", "#fde047"); }
      else if (d <= VENTANA.bien) { puntos.bien++; combo++; marcar("BIEN", "#86efac"); }
      else { puntos.fallo++; combo = 0; marcar("TARDE", "#fca5a5"); }
      mejor = Math.max(mejor, combo);
    }
    function cuadro(now) {
      if (!t0) t0 = now;
      const tt = now - t0 - PREVIO;
      if (tt < 0) marcar(tt < -450 ? "¿Listo?" : "¡Ya!", "#fff");
      else if (juicio.textContent === "¡Ya!") marcar("", "#fff");
      barra.style.width = Math.max(0, Math.min(100, tt / DURACION * 100)) + "%";
      for (const n of notas) {
        if (n.hecho) continue;
        const y = META + (n.t - tt) / VIAJE * (ALTO - META);
        if (n.t - tt < -VENTANA.bien) { n.hecho = true; n.el.remove(); puntos.fallo++; combo = 0; marcar("FALLO", "#f87171"); continue; }
        n.el.style.transform = `translateY(${y}px)`;
      }
      if (tt > DURACION + VENTANA.bien) return cerrar();
      raf = requestAnimationFrame(cuadro);
    }
    function cerrar() {
      if (termino) return; termino = true;
      cancelAnimationFrame(raf); document.removeEventListener("keydown", tecla, true);
      const total = notas.length, ok = puntos.perfecto + puntos.bien, pct = Math.round(100 * (puntos.perfecto + .5 * puntos.bien) / total);
      const frase = pct >= 90 ? "Increíble. ¿Seguro que no eres un robot?" : pct >= 50 ? "Nada mal para un cierre contable." : pct >= 15 ? "Difícil, ¿no? Era la idea." : "Las flechas ganaron esta vez.";
      cont.querySelector(".tcj").innerHTML = `<h2>Resultado</h2><div class="res"><div class="n">${pct}%</div>
        <p>${ok} de ${total} flechas · ${puntos.perfecto} perfectas · combo máximo ${mejor}</p><p><b>${frase}</b></p></div>
        <button type="button" class="tcjOtra" style="background:#fff;color:#1d4ed8;border:1px solid #1d4ed8">Jugar otra vez</button>
        <button type="button" class="tcjSeguir">Continuar al ingreso</button>`;
      cont.querySelector(".tcjOtra").onclick = () => window.TC_JUEGO(cont, fin);
      cont.querySelector(".tcjSeguir").onclick = () => fin({pct, ok, total});
    }
    document.addEventListener("keydown", tecla, true);
    raf = requestAnimationFrame(cuadro);
  };
})();
