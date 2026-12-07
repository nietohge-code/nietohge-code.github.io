/* Gino Nieto portfolio. Renders entirely from assets/manifest.json. No dependencies. */
(() => {
  "use strict";

  const doc = document.documentElement;
  doc.classList.add("js");

  const RM = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = RM.matches;

  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, kids = []) => {
    const n = document.createElement(tag);
    for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k in n && typeof v !== "string") n[k] = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of [].concat(kids)) if (c) n.append(c);
    return n;
  };

  const CAT_LABEL = { graphic: "Graphic Design", motion: "Motion & Video" };
  const ratio = (o) => (o && o.width > 0 && o.height > 0 ? o.width / o.height : 1);
  // Format from the real proportions: stories are tall, feed posts 4:5 (squares included), the rest horizontal.
  const formatOf = (o) => { const r = ratio(o); return r < 0.7 ? "story" : r <= 1.15 ? "feed" : "wide"; };
  const SHAPE = { story: 9 / 16, feed: 4 / 5, wide: 16 / 9 };
  const FORMAT_LABEL = { story: "Story", feed: "Feed", wide: "Horizontal" };

  /* ------------------------------------------------------------------ */
  /* Sound: videos open muted. Volume / mute is remembered in a cookie.  */
  /* ------------------------------------------------------------------ */
  const Sound = (() => {
    const KEY = "gn_sound";
    let vol = 0.7, muted = true;
    const m = document.cookie.match(/(?:^|;\s*)gn_sound=([^;]+)/);
    if (m) {
      const [v, mu] = decodeURIComponent(m[1]).split("|");
      if (!isNaN(+v)) vol = Math.min(1, Math.max(0, +v));
      muted = mu !== "0";
    }
    const subs = new Set();
    function save() {
      document.cookie = `${KEY}=${encodeURIComponent(vol.toFixed(2) + "|" + (muted ? 1 : 0))}; max-age=31536000; path=/; SameSite=Lax`;
      subs.forEach((f) => f());
    }
    return {
      get vol() { return vol; }, get muted() { return muted; },
      set(v, mu) { if (v != null) vol = Math.min(1, Math.max(0, v)); if (mu != null) muted = mu; save(); },
      apply(video) { video.volume = vol; video.muted = muted || vol === 0; },
      // the native controls also change the sound; remember that too
      watch(video) {
        video.addEventListener("volumechange", () => {
          if (video._quiet) { video._quiet = false; return; } // muted by us as a fallback, not by the visitor
          if (Math.abs(video.volume - vol) > 0.005 || video.muted !== muted) { vol = video.volume; muted = video.muted; save(); }
        });
      },
      onChange(f) { subs.add(f); },
    };
  })();

  /* ------------------------------------------------------------------ */
  /* Video budget: at most MAX videos play at once, best-placed first.   */
  /* ------------------------------------------------------------------ */
  const Videos = (() => {
    const MAX = 12;
    const scores = new Map(); // video -> score (0 = not wanted)
    let suspended = false;
    let queued = false;

    function apply() {
      queued = false;
      const ranked = [];
      scores.forEach((s, v) => { if (s > 0 && v.isConnected) ranked.push([s, v]); });
      ranked.sort((a, b) => b[0] - a[0]);
      const allow = new Set(suspended || reduced || document.hidden ? [] : ranked.slice(0, MAX).map((r) => r[1]));
      scores.forEach((s, v) => {
        if (!v.isConnected) { scores.delete(v); return; }
        if (allow.has(v)) {
          if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
        } else if (!v.paused) v.pause();
      });
    }
    const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(apply); } };

    return {
      set(v, s) { if (scores.get(v) !== s) { scores.set(v, s); schedule(); } },
      drop(v) { if (!v.paused) v.pause(); scores.delete(v); },
      suspend(on) { suspended = on; schedule(); },
      refresh: schedule,
    };
  })();
  document.addEventListener("visibilitychange", () => Videos.refresh());

  function cardMedia(item, { eager = false } = {}) {
    const alt = item.title || "Work sample";
    if (item.type === "video" && !reduced) {
      return el("video", {
        muted: true, playsInline: true, loop: true, preload: eager ? "auto" : "none",
        poster: item.poster || null, src: item.src,
        "aria-hidden": "true", tabindex: "-1", disablePictureInPicture: true,
      });
    }
    const src = item.type === "video" ? item.poster || "" : item.src;
    return el("img", {
      src, alt, loading: eager ? "eager" : "lazy", decoding: "async",
      width: item.width || null, height: item.height || null, draggable: "false",
    });
  }
  const aiBadge = () => el("span", { class: "ai-badge", title: "Made with AI", "aria-hidden": "true" }, [el("span", { class: "ai-star", text: "✦" }), "AI"]);
  // `muted` must also be set as an attribute for some browsers to allow autoplay.
  // Removing a <video> from the page does not stop it: it keeps its decoder and keeps downloading
  // until garbage collection. Enough of those and new videos can no longer start. Release explicitly.
  const releaseVideos = (root) => root && root.querySelectorAll("video").forEach((v) => {
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {}
  });
  const fixMuted = (v) => { if (v && v.tagName === "VIDEO") { v.muted = true; v.setAttribute("muted", ""); } };

  /* ------------------------------------------------------------------ */
  /* The wheel: a concave ring of cards around the viewer.               */
  /* The camera sits at the centre of the cylinder (perspective = radius)*/
  /* so cards at the sides come towards you and grow. The strip of items */
  /* is endless; only cards inside the field of view are in the DOM.     */
  /* ------------------------------------------------------------------ */
  function Ring(onOpen) {
    const ring = $("#ring");
    const track = $("#ring-track");
    let list = [];
    const live = new Map();         // virtual index k -> {a, video}
    let P = 700;                    // perspective = radius: camera at the centre
    let cardH = 240, gap = 20, cull = 1.1, pxPerCard = 190;
    let centres = [], total = 1;    // arc position (px) of each card's centre; cards have their own widths
    let rows = 1, rowH = 240, ys = []; // horizontal-only views stack two offset rows to fill the screen
    let pos = 0;                    // ring position, in cards
    let vel = 0;                    // cards per second (user-driven part)
    let dir = 1;                    // idle drift direction, follows the last input
    const IDLE = 0.32;              // cards per second
    let seek = null;                // target position when bringing a card to the front
    let hover = 0, hoverTarget = 0;
    let unfold = reduced ? 1 : 0, unfoldDur = 1.5;
    let paused = false, raf = 0, last = 0;
    let drag = null, suppressClick = false;
    let wheelAcc = 0;

    function measure() {
      const vw = window.innerWidth, vh = window.innerHeight;
      const phone = vw < 600;
      // front card width on screen; side cards grow by 1/cos(angle)
      const front = phone ? Math.min(vw * 0.4, vh * 0.26) : Math.min(vw * 0.12, vh * 0.27);
      P = phone ? vw * 0.9 : vw * 0.46;
      cardH = Math.round(front * 1.3);   // every card shares this height; width follows its format
      gap = Math.round(front * 0.1);
      cull = Math.min(1.3, Math.atan((vw / 2 + cardH * 2.2) / P));
      ring.style.perspective = P.toFixed(1) + "px";
      const ringY = 0.6;
      ring.style.perspectiveOrigin = `50% ${ringY * 100}%`;
      ring.style.setProperty("--ring-y", ringY * 100 + "%");
      layout();
    }

    // banners (wider than 2:1, e.g. 1920x600) keep their real shape so text is never cropped
    const widthOf = (item) => {
      const r = item.width && item.height ? item.width / item.height : 0;
      return Math.round(rowH * (r > 2 ? Math.min(r, 4) : SHAPE[formatOf(item)]));
    };
    function layout() {
      rows = list.length > 3 && list.every((i) => formatOf(i) === "wide") ? 2 : 1;
      rowH = rows === 2 ? Math.round(cardH * 0.47) : cardH;
      if (rows === 1) {
        let x = 0;
        centres = list.map((item) => { const w = widthOf(item); const c = x + w / 2; x += w + gap; return c; });
        ys = list.map(() => 0);
        total = Math.max(1, x);
      } else {
        // each piece goes to the shorter row; the lower row starts half a card later
        const acc = [0, Math.round(rowH * 0.9)];
        const placed = list.map((item) => {
          const r = acc[0] <= acc[1] ? 0 : 1, w = widthOf(item), c = acc[r] + w / 2;
          acc[r] += w + gap;
          return { item, c, r, y: (r ? 1 : -1) * (rowH + gap) / 2 };
        });
        // stretch the shorter row so both rows close the lap together (no hole at the seam)
        total = Math.max(1, acc[0], acc[1]);
        acc[1] -= Math.round(rowH * 0.9);
        placed.forEach((p) => { if (p.r === 1) p.c = rowH * 0.9 + (p.c - rowH * 0.9) * total / Math.max(1, acc[1]); else p.c *= total / Math.max(1, acc[0]); });
        placed.sort((a, b) => a.c - b.c);
        list = placed.map((p) => p.item);
        centres = placed.map((p) => p.c);
        ys = placed.map((p) => p.y);
      }
      pxPerCard = list.length ? total / list.length : cardH;
    }
    const mod = (k) => ((k % list.length) + list.length) % list.length;
    const itemAt = (k) => list[mod(k)];
    // arc position of virtual card k (the strip repeats forever)
    const centreOf = (k) => Math.floor(k / list.length) * total + centres[mod(k)];
    const posPx = () => { const f = Math.floor(pos); return centreOf(f) + (centreOf(f + 1) - centreOf(f)) * (pos - f); };

    function mount(k) {
      const item = itemAt(k);
      const media = cardMedia(item, { eager: true });
      fixMuted(media);
      const a = el("a", {
        class: "ring-card",
        href: "#work/" + encodeURIComponent(item.id),
        "aria-label": (item.title || "Work") + (item.category ? ", " + (CAT_LABEL[item.category] || "") : "") + (item.ai ? ", made with AI" : ""),
        draggable: "false",
      }, [media, item.ai ? aiBadge() : null]);
      const w = widthOf(item);
      a.style.width = w + "px"; a.style.height = rowH + "px";
      a.style.left = -w / 2 + "px"; a.style.top = -rowH / 2 + ys[mod(k)] + "px";
      a.addEventListener("click", (e) => {
        e.preventDefault();
        if (e.detail || suppressClick) return; // pointer clicks are resolved in pointerup (3D hit-testing misses side cards)
        onOpen(item.id, a);
      });
      a._open = () => onOpen(item.id, a);
      a.addEventListener("focus", () => { seek = k; kick(); });
      // keep DOM order = ring order so Tab moves card by card
      let before = null;
      live.forEach((c, kk) => { if (kk > k && (!before || kk < before.k)) before = { k: kk, a: c.a }; });
      track.insertBefore(a, before ? before.a : null);
      const rec = { a, video: media.tagName === "VIDEO" ? media : null };
      live.set(k, rec);
      return rec;
    }

    function unmount(k, rec) {
      if (rec.a.contains(document.activeElement)) return false; // never yank a focused card
      if (rec.video) { Videos.drop(rec.video); rec.video.removeAttribute("src"); rec.video.load(); }
      rec.a.remove();
      live.delete(k);
      return true;
    }

    function render() {
      if (!list.length) return;
      const e = 1 - Math.pow(1 - unfold, 3);
      const fan = 0.25 + 0.75 * e;                // intro: cards fan out from the front
      const here = posPx();
      const angle = (k) => ((centreOf(k) - here) / P) * fan;
      let k0 = Math.floor(pos), k1 = k0 + 1;
      while (angle(k0) > -cull && pos - k0 < 400) k0--;
      while (angle(k1) < cull && k1 - pos < 400) k1++;
      live.forEach((rec, k) => { if (k < k0 || k > k1) unmount(k, rec); });
      for (let k = k0; k <= k1; k++) {
        const t = angle(k);                       // angle from the front
        const at = Math.abs(t);
        let rec = live.get(k);
        if (at > cull) { if (rec) unmount(k, rec); continue; }
        if (!rec) rec = mount(k);
        const x = Math.sin(t) * P;
        const z = (1 - Math.cos(t)) * P;          // sides come towards the camera
        rec.a.style.transform =
          `translate3d(${x.toFixed(1)}px,0,${z.toFixed(1)}px) rotateY(${(-t * 57.29578).toFixed(2)}deg)`;
        if (rec.video) Videos.set(rec.video, !paused ? Math.round((1.5 - at) * 20) / 20 + 0.01 : 0); // plays from before it enters until after it leaves
      }
      if (!reduced && unfold < 1) ring.style.opacity = Math.min(1, unfold * 2.5).toFixed(3);
      else if (ring.style.opacity) ring.style.opacity = "";
    }

    function frame(now) {
      raf = 0;
      const dt = Math.min(0.05, (now - (last || now)) / 1000);
      last = now;
      if (unfold < 1) unfold = Math.min(1, unfold + dt / unfoldDur);
      hover += (hoverTarget - hover) * Math.min(1, dt * 6);
      if (seek != null) {
        const d = seek - pos;
        pos += d * Math.min(1, dt * (reduced ? 60 : 7));
        vel = 0;
        if (Math.abs(d) < 0.002) { pos = seek; seek = null; }
      } else if (!drag) {
        // user velocity decays back to nothing; idle drift keeps the last direction
        vel *= Math.exp(-dt * 2.4);
        if (Math.abs(vel) < 0.01) vel = 0;
        const ae = document.activeElement;
        const holding = ae !== ring && ring.contains(ae) && ae.matches(":focus-visible"); // keyboard user parked on a card
        const idle = reduced || holding ? 0 : IDLE * dir * (1 - hover * 0.8);
        pos += (idle + vel) * dt * rows; // two rows hold twice the cards per metre: keep the same on-screen speed
      }
      render();
      const moving = !reduced || vel || drag || seek != null || unfold < 1;
      if (!paused && !document.hidden && moving) loop();
    }
    const loop = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const kick = () => { if (!raf) last = 0; loop(); };

    // spinning by wheel or drag lets go of a focused card so it can scroll away
    function releaseFocus() {
      const ae = document.activeElement;
      if (ae && ae !== ring && ring.contains(ae)) ring.focus({ preventScroll: true });
    }

    // one shared impulse for wheel, swipe and keys. Positive = spin right
    // (cards travel to the right, so the position decreases).
    function impulse(amount) {
      if (!amount) return;
      releaseFocus();
      seek = null;
      dir = amount > 0 ? -1 : 1;
      if (reduced) { pos = Math.round(pos) - Math.sign(amount); render(); return; }
      vel = Math.max(-28, Math.min(28, vel - amount));
      kick();
    }

    window.addEventListener("wheel", (e) => {
      if (paused) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
      const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit;
      if (reduced) {
        wheelAcc += d;
        if (Math.abs(wheelAcc) >= 60) { impulse(-Math.sign(wheelAcc)); wheelAcc = 0; }
        return;
      }
      impulse(-d * 0.014);           // wheel down -> spin left, up -> right
    }, { passive: false });

    // drag / swipe: horizontal follows the finger, vertical maps like the wheel
    ring.addEventListener("pointerdown", (e) => {
      if (paused || e.button > 0) return;
      drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), axis: null, id: e.pointerId, v: 0 };
      suppressClick = false;
      seek = null;
      vel = 0;
      kick();
    });
    ring.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.axis) {
        const mx = Math.abs(e.clientX - drag.x), my = Math.abs(e.clientY - drag.y);
        if (Math.max(mx, my) < 6) return;
        drag.axis = mx >= my ? "x" : "y";
        suppressClick = true;
        releaseFocus();
        ring.classList.add("dragging");
        try { ring.setPointerCapture(e.pointerId); } catch (_) {}
      }
      const d = drag.axis === "x" ? e.clientX - drag.lx : e.clientY - drag.ly;
      drag.lx = e.clientX; drag.ly = e.clientY;
      const now = performance.now();
      const dts = Math.max(8, now - drag.t) / 1000;
      drag.t = now;
      if (d) dir = d > 0 ? -1 : 1;
      if (reduced) { wheelAcc += d; if (Math.abs(wheelAcc) > pxPerCard * 0.6) { pos -= Math.sign(wheelAcc); wheelAcc = 0; render(); } return; }
      pos -= d / pxPerCard;
      drag.v = drag.v * 0.4 + (-d / pxPerCard / dts) * 0.6;
      kick();
    });
    // find the card under the pointer from its projected box, nearest the front first
    function cardAt(x, y) {
      let best = null, bt = 9;
      live.forEach((rec, k) => {
        const r = rec.a.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) return;
        const t = Math.abs(centreOf(k) - posPx());
        if (best == null || t < bt) { best = rec.a; bt = t; }
      });
      return best;
    }
    const endDrag = (e) => {
      if (!drag) return;
      if (e && e.type === "pointerup" && !drag.axis && !paused) { const c = cardAt(e.clientX, e.clientY); if (c) c._open(); }
      if (!reduced && drag.axis) vel = performance.now() - drag.t > 90 ? 0 : Math.max(-28, Math.min(28, drag.v));
      drag = null;
      wheelAcc = 0;
      ring.classList.remove("dragging");
      setTimeout(() => { suppressClick = false; }, 0);
      kick();
    };
    ring.addEventListener("pointerup", endDrag);
    ring.addEventListener("pointercancel", endDrag);
    track.addEventListener("pointerover", (e) => { if (e.pointerType === "mouse" && e.target.closest(".ring-card")) { hoverTarget = 1; kick(); } });
    track.addEventListener("pointerout", (e) => { if (e.pointerType === "mouse") { hoverTarget = 0; kick(); } });

    document.addEventListener("keydown", (e) => {
      if (paused || e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key;
      if (k === "ArrowDown" || k === "ArrowRight" || k === "ArrowUp" || k === "ArrowLeft") {
        e.preventDefault();
        const fwd = k === "ArrowRight" || k === "ArrowUp";
        if (reduced) { impulse(fwd ? 1 : -1); return; }
        // a key press nudges roughly one card
        impulse(fwd ? 2.6 : -2.6);
      }
    });

    document.addEventListener("visibilitychange", () => { if (!document.hidden) kick(); });
    let rw = window.innerWidth, rh = window.innerHeight, rt = 0;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    window.addEventListener("resize", () => {
      if (coarse && Math.abs(window.innerWidth - rw) < 2 && Math.abs(window.innerHeight - rh) < 80) return; // ignore phone URL-bar jitter
      rw = window.innerWidth; rh = window.innerHeight;
      cancelAnimationFrame(rt);
      rt = requestAnimationFrame(() => {
        const keep = list.length ? posPx() / total : 0;   // stay on the same piece
        clear(); measure();
        if (list.length) pos = posToIndex(keep * total);
        render(); kick();
      });
    });
    // inverse of posPx for the first lap: arc px -> fractional card index
    function posToIndex(px) {
      for (let i = 0; i < centres.length - 1; i++) if (px <= centres[i + 1]) return i + Math.max(0, (px - centres[i]) / (centres[i + 1] - centres[i]));
      return centres.length - 1;
    }

    function clear() {
      live.forEach((rec) => { if (rec.video) { Videos.drop(rec.video); rec.video.removeAttribute("src"); rec.video.load(); } rec.a.remove(); });
      live.clear();
    }

    let fadeTimer = 0;
    function setItems(items, animate) {
      const apply = () => {
        clear();
        list = items;
        layout();
        pos = 0; vel = 0; seek = null;
        $(".ring-empty")?.remove();
        if (!list.length) { ring.append(el("p", { class: "ring-empty", text: "Nothing here yet." })); return; }
        if (animate && !reduced) { unfold = 0; unfoldDur = 0.9; }
        ring.classList.remove("fading");
        render(); kick();
      };
      clearTimeout(fadeTimer);
      if (animate && !reduced && list.length) { ring.classList.add("fading"); fadeTimer = setTimeout(apply, 180); }
      else apply();
    }

    measure();
    return {
      setItems,
      list: () => list,
      pause(on) { paused = on; if (on) { live.forEach((r) => r.video && Videos.set(r.video, 0)); } else { render(); kick(); } },
      setReduced() { unfold = 1; render(); kick(); },
      state: () => ({ pos, vel, dir, mounted: live.size }),
      focusFront() {
        let best = null, bd = 1e9;
        live.forEach((r, k) => { const d = Math.abs(k - pos); if (d < bd) { bd = d; best = r.a; } });
        return best;
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* Detail view: overlay with media, info, gallery strip, hash routing. */
  /* ------------------------------------------------------------------ */
  function Detail(byId, getList, hooks) {
    const root = $("#detail");
    const stage = $("#d-stage"), strip = $("#d-strip");
    const tTitle = $("#d-title"), tCat = $("#d-cat"), tDesc = $("#d-desc"), tMeta = $("#d-meta"), tCount = $("#d-count");
    let current = null, seq = [], opener = null, pushed = false, isOpen = false, closeTimer = 0;

    function assetsOf(item) {
      const main = {
        type: item.type, src: item.src, poster: item.poster, width: item.width, height: item.height,
        full: item.full, youtube: item.youtube, main: true,
      };
      const g = Array.isArray(item.gallery) ? item.gallery.filter((x) => x && x.src) : [];
      // the gallery often repeats the main asset: skip anything with the same file
      const seen = new Set([item.src, item.full].filter(Boolean));
      return [main, ...g.filter((x) => !seen.has(x.src) && !seen.has(x.full) && (seen.add(x.src), true))];
    }

    function showAsset(asset, item) {
      releaseVideos(stage);
      stage.textContent = "";
      hooks.soundNotice(false);
      const frame = el("div", { class: "stage-frame" });
      let node;
      if (asset.main && asset.youtube) {
        frame.style.setProperty("--ar", 16 / 9);
        node = el("iframe", {
          src: "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(asset.youtube) + "?rel=0&modestbranding=1&playsinline=1" + (reduced ? "" : "&autoplay=1"),
          title: (item.title || "Video") + " on YouTube",
          allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
          allowfullscreen: true, loading: "lazy", referrerpolicy: "strict-origin-when-cross-origin",
        });
      } else if (asset.type === "video") {
        frame.style.setProperty("--ar", ratio(asset));
        const withSound = asset.main && asset.full;
        node = el("video", {
          src: withSound ? asset.full : asset.src, poster: asset.poster || null,
          playsInline: true, preload: "metadata",
          controls: withSound || reduced ? true : null,
          loop: withSound ? null : true,
          muted: true,
          autoplay: reduced ? null : true,
          "aria-label": item.title || "Video",
        });
        fixMuted(node);
        if (withSound) {
          Sound.apply(node);
          Sound.watch(node);
          if (Sound.muted || Sound.vol === 0) hooks.soundNotice();
        }
        if (!reduced) {
          const p = node.play && node.play();
          if (p && p.catch) p.catch((err) => {
            if (err && err.name === "NotAllowedError" && !node.muted) {
              node._quiet = true; node.muted = true; hooks.soundNotice();
              node.play().catch(() => {});
            }
          });
        }
      } else {
        frame.style.setProperty("--ar", ratio(asset));
        node = el("img", { src: asset.src, alt: item.title || "Work sample", decoding: "async" });
      }
      frame.append(node);
      stage.append(frame);
    }

    function render(item) {
      current = item;
      const assets = assetsOf(item);
      tCat.textContent = [CAT_LABEL[item.category], FORMAT_LABEL[formatOf(item)]].filter(Boolean).join(" · ");
      if (item.ai) tCat.append(" ", el("span", { class: "ai-badge inline" }, [el("span", { class: "ai-star", text: "✦" }), "Made with AI"]));
      tTitle.textContent = item.title || "Untitled";
      tDesc.textContent = item.description || "";
      tMeta.textContent = "";
      const rows = [
        ["Client", item.client],
        ["Year", item.year],
        ["Role", item.role],
        ["Tools", Array.isArray(item.tools) ? item.tools.join(", ") : item.tools],
      ];
      for (const [k, v] of rows) if (v) tMeta.append(el("dt", { text: k }), el("dd", { text: v }));

      strip.textContent = "";
      if (assets.length > 1) {
        assets.forEach((as, n) => {
          const thumbSrc = as.type === "video" ? as.poster : as.src;
          const b = el("button", {
            type: "button", class: "thumb" + (as.type === "video" ? " is-video" : ""),
            "aria-label": `Show ${as.type === "video" ? "video" : "image"} ${n + 1} of ${assets.length}`,
            "aria-current": n === 0 ? "true" : "false",
          }, thumbSrc ? el("img", { src: thumbSrc, alt: "", loading: "lazy", decoding: "async" }) : null);
          b.addEventListener("click", () => {
            strip.querySelectorAll(".thumb").forEach((t) => t.setAttribute("aria-current", "false"));
            b.setAttribute("aria-current", "true");
            showAsset(as, item);
          });
          strip.append(b);
        });
      }
      showAsset(assets[0], item);
      const pos = seq.indexOf(item.id);
      tCount.textContent = pos >= 0 ? `${pos + 1} / ${seq.length}` : "";
      document.title = (item.title || "Work") + " — Gino Nieto";
    }

    function open(id, from, list, viaHash) {
      const item = byId.get(id);
      if (!item) return false;
      clearTimeout(closeTimer);
      seq = (list || getList()).map((i) => i.id);
      if (!seq.includes(id)) seq = [id];
      if (!isOpen) {
        opener = from || document.activeElement;
        isOpen = true;
        const sbw = window.innerWidth - doc.clientWidth;
        doc.style.paddingRight = sbw ? sbw + "px" : "";
        doc.classList.add("lock");
        root.hidden = false;
        root.classList.remove("closing");
        requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("open")));
        hooks.pause(true);
        $("#d-close").focus({ preventScroll: true });
      }
      render(item);
      const hash = "#work/" + encodeURIComponent(id);
      if (!viaHash && location.hash !== hash) {
        if (pushed) history.replaceState(null, "", hash);
        else { history.pushState({ detail: true }, "", hash); pushed = true; }
      }
      return true;
    }

    function finishClose() {
      isOpen = false;
      root.classList.remove("open");
      root.classList.add("closing");
      stage.querySelectorAll("video").forEach((v) => v.pause());
      hooks.soundNotice(false);
      closeTimer = setTimeout(() => {
        root.hidden = true;
        releaseVideos(stage);
        stage.textContent = ""; // stops YouTube / video playback
        strip.textContent = "";
        doc.classList.remove("lock");
        doc.style.paddingRight = "";
      }, reduced ? 0 : 220);
      document.title = "Gino Nieto — Graphic Design & Motion";
      hooks.pause(false);
      const target = opener && opener.isConnected ? opener : hooks.fallbackFocus && hooks.fallbackFocus();
      if (target) target.focus({ preventScroll: true });
      opener = null;
    }

    function close() {
      if (!isOpen) return;
      if (pushed) { pushed = false; history.back(); return; } // hashchange will finish
      history.replaceState(null, "", location.pathname + location.search);
      finishClose();
    }

    function step(d) {
      if (!current || !seq.length) return;
      const pos = seq.indexOf(current.id);
      const next = seq[(pos + d + seq.length) % seq.length];
      open(next);
    }

    window.addEventListener("hashchange", () => {
      const m = location.hash.match(/^#work\/(.+)$/);
      if (m) { if (!open(decodeURIComponent(m[1]), null, null, true) && isOpen) finishClose(); }
      else if (isOpen) { pushed = false; finishClose(); }
    });

    root.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); });
    $("#d-close").addEventListener("click", close);
    $("#d-prev").addEventListener("click", () => step(-1));
    $("#d-next").addEventListener("click", () => step(1));

    document.addEventListener("keydown", (e) => {
      if (!isOpen) return;
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      const tag = (e.target.tagName || "").toLowerCase();
      if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && tag !== "video" && tag !== "iframe" && tag !== "input") {
        e.preventDefault(); step(e.key === "ArrowRight" ? 1 : -1); return;
      }
      if (e.key === "Tab") {
        const f = [...root.querySelectorAll('button, [href], video[controls], iframe, [tabindex]:not([tabindex="-1"])')]
          .filter((n) => !n.disabled && n.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    });

    // swipe left / right on the media to move between pieces
    let sw = null;
    stage.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") sw = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    stage.addEventListener("pointerup", (e) => {
      if (!sw) return;
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4 && Date.now() - sw.t < 800) step(dx < 0 ? 1 : -1);
      sw = null;
    });
    stage.addEventListener("pointercancel", () => { sw = null; });

    return {
      open,
      fromHash() {
        const m = location.hash.match(/^#work\/(.+)$/);
        if (m) open(decodeURIComponent(m[1]), null, null, true);
      },
    };
  }
  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */
  function fillSite(site) {
    if (!site) return;
    document.querySelectorAll('[data-site="name"]').forEach((n) => { if (site.name) n.textContent = site.name; });
    document.querySelectorAll('[data-site="tagline"]').forEach((n) => { if (site.tagline) n.textContent = site.tagline; });
    document.querySelectorAll('[data-site="email"]').forEach((n) => { if (site.email) n.textContent = site.email; });
    document.querySelectorAll('[data-site="email-link"]').forEach((n) => { if (site.email) n.href = "mailto:" + site.email; });
    document.querySelectorAll('[data-site="linkedin-link"]').forEach((n) => { if (site.linkedin) n.href = site.linkedin; });
  }

  const validItem = (i) => i && !i.hidden && typeof i.id === "string" && i.src && (i.type === "image" || i.type === "video");

  // Spread videos evenly among stills (proportional merge), keeping each kind's own order.
  function interleave(items) {
    const img = items.filter((i) => i.type !== "video");
    const vid = items.filter((i) => i.type === "video");
    const out = [], n = items.length;
    let a = 0, b = 0;
    for (let k = 1; k <= n; k++) {
      const wantVid = Math.round((k * vid.length) / n) > b;
      if ((wantVid && b < vid.length) || a >= img.length) out.push(vid[b++]);
      else out.push(img[a++]);
    }
    return out;
  }

  /* Sound settings: a header button opens a small panel (mute + volume). */
  /* Returns notice(show): the "sound is off" hint shown when a video opens. */
  function SoundUI() {
    const btn = $("#sound-btn"), panel = $("#sound-panel"), range = $("#sound-vol"), mute = $("#sound-mute");
    const toast = $("#sound-toast");
    let hideTimer = 0;
    function sync() {
      const off = Sound.muted || Sound.vol === 0;
      btn.classList.toggle("off", off);
      btn.setAttribute("aria-label", off ? "Sound settings, sound is off" : "Sound settings, sound is on");
      range.value = Math.round(Sound.vol * 100);
      mute.setAttribute("aria-checked", String(!off));
      mute.querySelector(".lbl").textContent = off ? "Sound off" : "Sound on";
      document.querySelectorAll("#d-stage video[controls]").forEach((v) => Sound.apply(v));
      if (!off) notice(false);
    }
    function openPanel(on) {
      panel.hidden = !on;
      btn.setAttribute("aria-expanded", String(on));
      if (on) range.focus({ preventScroll: true });
    }
    btn.addEventListener("click", () => openPanel(panel.hidden));
    range.addEventListener("input", () => Sound.set(range.value / 100, range.value == 0));
    mute.addEventListener("click", () => {
      const off = Sound.muted || Sound.vol === 0;
      Sound.set(off && Sound.vol === 0 ? 0.7 : null, !off);
    });
    document.addEventListener("pointerdown", (e) => {
      if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target) && !e.target.closest("#sound-toast")) openPanel(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !panel.hidden) { e.stopImmediatePropagation(); openPanel(false); btn.focus(); }
    }, true);
    $("#sound-toast-btn").addEventListener("click", () => openPanel(true));
    Sound.onChange(sync);
    sync();
    function notice(show = true) {
      clearTimeout(hideTimer);
      toast.classList.toggle("show", !!show);
      if (show) hideTimer = setTimeout(() => toast.classList.remove("show"), 6000);
    }
    return notice;
  }

  async function boot() {
    $("#year").textContent = String(new Date().getFullYear());
    if (window.matchMedia("(pointer: coarse)").matches) $("#hint").textContent = "Swipe to spin the wheel. Tap any piece to open it.";

    let data;
    try {
      const res = await fetch("assets/manifest.json?v=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      data = await res.json();
    } catch (err) {
      $("#ring").append(el("p", { class: "ring-empty", text: "The work could not be loaded. Refresh the page to try again." }));
      doc.classList.add("ready");
      return;
    }

    fillSite(data.site);
    // `unlisted` pieces open from their direct link (#work/id) but stay off the wheel and the counts.
    const all = (data.items || []).filter(validItem);
    const items = all.filter((i) => !i.unlisted);
    const byId = new Map(all.map((i) => [i.id, i]));

    // Order set in the admin panel is used as-is. Otherwise `hero` picks which pieces come first
    // and the rest alternate stills and videos. Every visible item is on the wheel.
    // Fresh random mix on every load; interleave keeps videos evenly spread.
    const shuffled = items.slice();
    for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    let ordered = interleave(shuffled);
    if (data.order !== "manual") {
      const first = (data.hero || []).map((id) => byId.get(id)).filter(Boolean);
      const firstSet = new Set(first);
      ordered = [...first, ...interleave(items.filter((i) => !firstSet.has(i)))];
    }

    const kindOf = (i) => (i.type === "video" ? "video" : "graphic");
    const match = (i, k) => (k === "video" || k === "graphic" ? kindOf(i) === k : formatOf(i) === k);
    for (const k of ["all", "graphic", "video", "story", "feed", "wide"]) {
      const n = k === "all" ? items.length : items.filter((i) => match(i, k)).length;
      const s = document.querySelector(`[data-count="${k}"]`);
      if (s) s.textContent = n;
      // a format with nothing in it gets no button
      if (k !== "all" && !n) document.querySelector(`.chip[data-filter="${k}"]`)?.remove();
    }

    const notice = SoundUI();
    let detail;
    const ring = Ring((id, node) => detail.open(id, node, ring.list()));
    detail = Detail(byId, () => ring.list(), {
      pause(on) { Videos.suspend(on); ring.pause(on); },
      fallbackFocus: () => ring.focusFront() || $("#ring"),
      soundNotice: notice,
    });

    const chips = [...document.querySelectorAll(".chip")];
    // two independent filters: kind (graphics / videos) and format. "All" clears both;
    // clicking an active chip turns it off.
    const sel = { kind: null, fmt: null };
    const groupOf = (f) => (f === "graphic" || f === "video" ? "kind" : "fmt");
    chips.forEach((c) => c.addEventListener("click", () => {
      const f = c.dataset.filter;
      if (f === "all") { if (!sel.kind && !sel.fmt) return; sel.kind = sel.fmt = null; }
      else { const g = groupOf(f); sel[g] = sel[g] === f ? null : f; }
      chips.forEach((x) => {
        const xf = x.dataset.filter;
        x.setAttribute("aria-pressed", String(xf === "all" ? !sel.kind && !sel.fmt : sel[groupOf(xf)] === xf));
      });
      ring.setItems(interleave(ordered.filter((i) => (!sel.kind || kindOf(i) === sel.kind) && (!sel.fmt || formatOf(i) === sel.fmt))), true);
    }));

    ring.setItems(ordered, false);
    detail.fromHash();

    RM.addEventListener?.("change", (e) => {
      reduced = e.matches;
      ring.setReduced();
      Videos.refresh();
    });

    requestAnimationFrame(() => doc.classList.add("ready"));
    window.__portfolio = { ring, items }; // handy for testing in the console
  }

  boot();
})();
