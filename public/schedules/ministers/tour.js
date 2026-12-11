// First-visit guided tour for the minister pages (sign-up form and "My page").
// Usage: ftbTour.start(key, steps, { force }) where each step is
// { el: "#selector" | null, title, text }. A step whose element is missing or hidden is skipped;
// a step with no element shows as a centered card. Finishing or skipping remembers the key in
// localStorage so the tour only appears once; a "Show me around" link can replay it with force.
(function () {
  const PREFIX = "ftb-tour-done:";
  const css = `
.ftbt-shade{position:fixed;inset:0;z-index:9998;background:transparent}
.ftbt-hole{position:fixed;z-index:9999;border-radius:6px;box-shadow:0 0 0 4px rgba(184,145,58,.9),0 0 0 9999px rgba(35,31,28,.58);pointer-events:none;transition:top .25s,left .25s,width .25s,height .25s}
.ftbt-hole.none{box-shadow:0 0 0 9999px rgba(35,31,28,.58)}
.ftbt-pop{position:fixed;z-index:10000;width:min(360px,calc(100vw - 24px));background:#f8f5ee;color:#231f1c;border:1px solid #dfd9cc;border-top:3px solid #b8913a;border-radius:4px;padding:1rem 1.1rem .9rem;box-shadow:0 12px 32px rgba(0,0,0,.28);font-family:"EB Garamond",Garamond,"Times New Roman",serif;font-size:1.15rem;line-height:1.45}
.ftbt-pop h2{font-weight:600;font-size:1.35rem;margin:0 0 .3rem}
.ftbt-pop p{margin:0}
.ftbt-step{font-variant-caps:all-small-caps;letter-spacing:.12em;color:#b3261e;font-size:1rem;margin:0 0 .15rem!important}
.ftbt-btns{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-top:.9rem}
.ftbt-btns button{font:inherit;font-weight:600;font-size:1.05rem;min-height:44px;padding:.4rem 1rem;border-radius:3px;cursor:pointer;border:1px solid #dfd9cc;background:#f8f5ee;color:#231f1c}
.ftbt-btns .ftbt-next{border:0;background:#6b1f2a;color:#f8f5ee;margin-left:auto}
.ftbt-btns .ftbt-next:hover{background:#521620}
.ftbt-btns .ftbt-skip{border:0;background:none;padding:.4rem .3rem;color:#544b43;text-decoration:underline;font-weight:400}
.ftbt-pop button:focus-visible{outline:2px solid #1e3a6e;outline-offset:2px}
@media (prefers-reduced-motion:reduce){.ftbt-hole{transition:none}}`;

  const seen = (key) => { try { return localStorage.getItem(PREFIX + key) === "1"; } catch (e) { return false; } };
  const remember = (key) => { try { localStorage.setItem(PREFIX + key, "1"); } catch (e) {} };
  const visible = (el) => !!el && el.getClientRects().length > 0 && !el.closest("[hidden]");
  let active = null;

  function start(key, steps, opts = {}) {
    if (active) active.close(false);
    if (!opts.force && seen(key)) return false;
    const list = steps.filter((s) => !s.el || visible(document.querySelector(s.el)));
    if (!list.length) return false;
    if (!document.getElementById("ftbt-css")) { const st = document.createElement("style"); st.id = "ftbt-css"; st.textContent = css; document.head.appendChild(st); }

    const before = document.activeElement;
    const shade = document.createElement("div"); shade.className = "ftbt-shade";
    const hole = document.createElement("div"); hole.className = "ftbt-hole";
    const pop = document.createElement("div"); pop.className = "ftbt-pop";
    pop.setAttribute("role", "dialog"); pop.setAttribute("aria-modal", "true"); pop.setAttribute("aria-labelledby", "ftbt-title");
    document.body.append(shade, hole, pop);
    let i = 0;

    function place() {
      const s = list[i];
      const el = s.el && document.querySelector(s.el);
      const pw = pop.offsetWidth, ph = pop.offsetHeight, vw = innerWidth, vh = innerHeight, pad = 8, gap = 14;
      if (!el) {
        hole.className = "ftbt-hole none"; Object.assign(hole.style, { top: vh / 2 + "px", left: vw / 2 + "px", width: "0px", height: "0px" });
        pop.style.top = Math.max(12, (vh - ph) / 2) + "px"; pop.style.left = Math.max(12, (vw - pw) / 2) + "px";
        return;
      }
      const r = el.getBoundingClientRect();
      hole.className = "ftbt-hole";
      Object.assign(hole.style, { top: r.top - pad + "px", left: r.left - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
      let top;
      if (r.bottom + pad + gap + ph <= vh - 12) top = r.bottom + pad + gap;            // below
      else if (r.top - pad - gap - ph >= 12) top = r.top - pad - gap - ph;               // above
      else top = vh - ph - 12;                                                           // tall target: pin to bottom
      const left = Math.min(Math.max(12, r.left + r.width / 2 - pw / 2), vw - pw - 12);
      pop.style.top = top + "px"; pop.style.left = left + "px";
    }

    function show() {
      const s = list[i], last = i === list.length - 1;
      pop.innerHTML = `${list.length > 1 ? `<p class="ftbt-step">Step ${i + 1} of ${list.length}</p>` : ""}<h2 id="ftbt-title"></h2><p class="ftbt-text"></p>
        <div class="ftbt-btns">${last ? "" : '<button type="button" class="ftbt-skip">Skip the tour</button>'}${i ? '<button type="button" class="ftbt-back">Back</button>' : ""}<button type="button" class="ftbt-next">${last ? "Got it" : "Next"}</button></div>`;
      pop.querySelector("#ftbt-title").textContent = s.title;
      pop.querySelector(".ftbt-text").textContent = s.text;
      const el = s.el && document.querySelector(s.el);
      if (el) {
        const r = el.getBoundingClientRect();
        const fits = r.height + 200 < innerHeight;
        if (r.top < 12 || r.bottom > innerHeight - 12 || !fits) el.scrollIntoView({ block: fits ? "center" : "start", behavior: "instant" });
      }
      place();
      pop.querySelector(".ftbt-next").focus();
    }

    function close(done) {
      remember(key);
      removeEventListener("resize", place); removeEventListener("scroll", place, true); document.removeEventListener("keydown", onKey, true);
      shade.remove(); hole.remove(); pop.remove(); active = null;
      if (before && before.focus) before.focus({ preventScroll: true });
      if (opts.onClose) opts.onClose(done);
    }

    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); close(false); }
      else if (e.key === "Tab") { // keep focus inside the card
        const b = [...pop.querySelectorAll("button")]; const at = b.indexOf(document.activeElement);
        e.preventDefault(); b[(at + (e.shiftKey ? b.length - 1 : 1)) % b.length].focus();
      }
    }

    pop.addEventListener("click", (e) => {
      if (e.target.closest(".ftbt-next")) { if (i === list.length - 1) close(true); else { i++; show(); } }
      else if (e.target.closest(".ftbt-back")) { i--; show(); }
      else if (e.target.closest(".ftbt-skip")) close(false);
    });
    addEventListener("resize", place); addEventListener("scroll", place, true); document.addEventListener("keydown", onKey, true);
    active = { close };
    show();
    return true;
  }

  window.ftbTour = { start, seen };
})();
