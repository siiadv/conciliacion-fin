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
  const BPM = 190, PASO = 60000 / BPM / 4;          // semicorchea ≈ 79 ms: las flechas caen sobre la grilla de la música
  const DURACION = 4000, VIAJE = 520, PREVIO = 4 * 60000 / BPM, ANCHO = 62, ALTO = 380, META = 34;
  const MKEY = "tcj:silencio";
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
  .tcj .tcjMute{background:#fff!important;color:#374151!important;border:1px solid #d1d5db!important;font-weight:500!important;padding:6px!important;margin-top:8px!important}
  .tcj button{margin-top:12px;width:100%;padding:10px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;font:600 14px Inter,system-ui,sans-serif;cursor:pointer}`;

  const flecha = (rot, color) => rot === null
    ? `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7" fill="${color}" stroke="#fff" stroke-width="2"/></svg>`
    : `<svg viewBox="0 0 20 20" style="transform:rotate(${rot}deg)"><path d="M10 2 L18 11 H13 V18 H7 V11 H2 Z" fill="${color}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

  // secuencia: notas muy seguidas, saltos entre esquinas opuestas y acordes de 2 y 3 flechas
  function secuencia() {
    const n = [];
    let prev = 2;
    for (let k = 0; k * PASO < DURACION - 150; k++) {
      // en cada tiempo fuerte siempre hay flecha; en las semicorcheas, casi siempre
      if (k % 4 !== 0 && Math.random() < .3) continue;
      const t = k * PASO, r = Math.random();
      const lados = k % 8 === 0 ? (r < .5 ? 3 : 2) : r < .12 ? 3 : r < .4 ? 2 : 1;
      const set = new Set();
      while (set.size < lados) { let c = Math.floor(Math.random() * 5); if (lados === 1 && Math.random() < .7) c = (prev + 2 + Math.floor(Math.random() * 2)) % 5; set.add(c); }
      set.forEach(c => n.push({t, c, hecho: false}));
      prev = [...set][0];
    }
    return n;
  }

  /* BGM hardcore generada en el momento con Web Audio (sin archivos ni samples): bombo distorsionado a 190 BPM,
     platillos de ruido, bajo en contratiempo y un arpegio de sierras desafinadas en La menor. */
  function musica(silencio) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    const ctx = new AC(), master = ctx.createGain(), comp = ctx.createDynamicsCompressor();
    master.gain.value = silencio ? 0 : .55; master.connect(comp); comp.connect(ctx.destination);
    const dist = ctx.createWaveShaper(), curva = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curva[i] = Math.tanh(x * 9); }
    dist.curve = curva; dist.connect(master);
    const ruido = ctx.createBuffer(1, ctx.sampleRate * .3, ctx.sampleRate), d = ruido.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const spb = 60 / BPM, inicio = ctx.currentTime + .06, fin = inicio + PREVIO / 1000 + DURACION / 1000 + .3;
    const hz = m => 440 * Math.pow(2, (m - 69) / 12);
    const env = (g, t, a, dec, v) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(.0008, t + a + dec); };
    function bombo(t) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(42, t + .13);
      env(g, t, .002, .22, 1); o.connect(g); g.connect(dist); o.start(t); o.stop(t + .26); }
    function plato(t, largo, v) { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = ruido; f.type = "highpass"; f.frequency.value = 7000;
      env(g, t, .001, largo, v); s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + largo + .02); }
    function clic(t) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 1760; env(g, t, .001, .06, .35); o.connect(g); g.connect(master); o.start(t); o.stop(t + .08); }
    function bajo(t, m) { const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(); o.type = "sawtooth"; o.frequency.value = hz(m);
      f.type = "lowpass"; f.frequency.value = 900; env(g, t, .003, spb / 2 - .02, .35); o.connect(f); f.connect(g); g.connect(dist); o.start(t); o.stop(t + spb / 2); }
    function lead(t, m) { const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = "lowpass"; f.frequency.setValueAtTime(5200, t); f.frequency.exponentialRampToValueAtTime(1400, t + .07);
      env(g, t, .003, spb / 4 - .01, .13); f.connect(g); g.connect(master);
      for (const det of [-14, 0, 13]) { const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = hz(m); o.detune.value = det; o.connect(f); o.start(t); o.stop(t + spb / 4); } }
    // cuenta regresiva de 4 tiempos y luego la canción
    for (let b = 0; b < 4; b++) clic(inicio + b * spb);
    const t1 = inicio + 4 * spb, arpegio = [69, 72, 76, 72, 81, 76, 72, 76, 69, 72, 77, 72, 81, 77, 72, 77];
    for (let k = 0; t1 + k * spb / 4 < fin; k++) {
      const t = t1 + k * spb / 4, beat = Math.floor(k / 4), bar = Math.floor(beat / 4);
      if (k % 4 === 0) bombo(t);
      if (k % 4 === 2) { bajo(t, bar % 2 ? 41 : 45); plato(t, .09, .3); } else plato(t, .025, .14);
      if (k % 16 === 0) plato(t, .5, .25);
      lead(t, arpegio[k % 16] + (bar % 2 ? -2 : 0));
    }
    const lat = ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000;
    return {ctx, master, retraso: 60 + lat, parar() { master.gain.setTargetAtTime(0, ctx.currentTime, .05); setTimeout(() => ctx.close(), 300); }};
  }

  window.TC_JUEGO = function (cont, fin) {
    if (!document.getElementById("tcjCss")) { const st = document.createElement("style"); st.id = "tcjCss"; st.textContent = css; document.head.appendChild(st); }
    const notas = secuencia();
    cont.innerHTML = `<div class="tcj"><h2>Antes de entrar…</h2><p>Pulsa cada flecha cuando llegue a su casilla de arriba. Son 4 segundos. Suerte.</p>
      <div class="teclas"><b>Q</b><b class="v"></b><b>E</b><b class="v"></b><b>S</b><b class="v"></b><b>Z</b><b class="v"></b><b>C</b></div>
      <div class="pista">${CARRILES.map((k, i) => `<div class="carril" style="left:${i * ANCHO}px"><div class="meta" data-m="${i}">${flecha(k.rot, "rgba(255,255,255,.35)")}</div></div>`).join("")}<div class="juicio"></div></div>
      <div class="barra"><i></i></div><button type="button" class="tcjMute">${localStorage.getItem(MKEY) ? "🔇 Música apagada" : "🔊 Música encendida"}</button></div>`;
    const pista = cont.querySelector(".pista"), juicio = cont.querySelector(".juicio"), barra = cont.querySelector(".barra i");
    const metas = [...cont.querySelectorAll(".meta")];
    notas.forEach(n => { n.el = document.createElement("div"); n.el.className = "nota"; n.el.style.left = (n.c * ANCHO) + "px"; n.el.style.background = CARRILES[n.c].color + "33";
      n.el.innerHTML = flecha(CARRILES[n.c].rot, CARRILES[n.c].color); n.el.style.transform = `translateY(${ALTO}px)`; pista.appendChild(n.el); });
    const bgm = musica(!!localStorage.getItem(MKEY));
    const mute = cont.querySelector(".tcjMute");
    mute.onclick = () => { const off = !localStorage.getItem(MKEY); off ? localStorage.setItem(MKEY, "1") : localStorage.removeItem(MKEY);
      if (bgm) bgm.master.gain.value = off ? 0 : .55; mute.textContent = off ? "🔇 Música apagada" : "🔊 Música encendida"; mute.blur(); };
    const puntos = {perfecto: 0, bien: 0, fallo: 0};
    let t0 = performance.now() + (bgm ? bgm.retraso : 0), raf = 0, combo = 0, mejor = 0, termino = false;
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
      cancelAnimationFrame(raf); document.removeEventListener("keydown", tecla, true); if (bgm) bgm.parar();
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
