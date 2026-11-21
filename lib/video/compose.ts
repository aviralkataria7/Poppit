import 'server-only';
import { FORMAT_SIZE, type Scene, type Storyboard, type VideoFormat, type VideoTone } from './storyboard';

// Turns a storyboard into a Hyperframes project (index.html + one file per scene), following the
// Hyperframes contract: every timed element is a .clip with data-start/data-duration, each scene
// registers one paused GSAP timeline, nothing depends on wall-clock time, assets are local files.
// Text from the AI or the brand is always escaped: it only ever fills template slots.

export type ComposeInput = {
  storyboard: Storyboard;
  /** Local image per scene index (e.g. "assets/img-0.jpg") and its width / height. */
  images: Record<number, { path: string; ratio: number }>;
  /** Local video per clip scene index (e.g. "assets/clip-2.mp4"). */
  clips: Record<number, string>;
  logo: string | null;
  colors: string[];
  brandName: string | null;
  /** Music file (local) and the beats to cut on, or null for no music. */
  music: { path: string; offset: number; beats: number[] } | null;
};

export type Composition = { files: Record<string, string>; duration: number; width: number; height: number; cuts: number[] };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const num = (n: number) => Number(n.toFixed(3));

type Style = { headFont: string; bodyFont: string; weight: number; enter: number; ease: string; stagger: number; blur: boolean };
const TONE_STYLE: Record<VideoTone, Style> = {
  default: { headFont: 'Inter', bodyFont: 'Inter', weight: 900, enter: 0.45, ease: 'power3.out', stagger: 0.08, blur: false },
  polished: { headFont: 'Montserrat', bodyFont: 'Inter', weight: 800, enter: 0.6, ease: 'power2.out', stagger: 0.1, blur: true },
  'app-store': { headFont: 'Poppins', bodyFont: 'Poppins', weight: 700, enter: 0.5, ease: 'power3.out', stagger: 0.09, blur: false },
  cinematic: { headFont: 'Playfair Display', bodyFont: 'Inter', weight: 700, enter: 0.8, ease: 'power2.out', stagger: 0.14, blur: true },
  chaotic: { headFont: 'Archivo Black', bodyFont: 'Inter', weight: 400, enter: 0.28, ease: 'back.out(2.2)', stagger: 0.05, blur: false },
  deadpan: { headFont: 'Space Mono', bodyFont: 'Space Mono', weight: 700, enter: 0.35, ease: 'power1.out', stagger: 0.12, blur: false },
  'yc-parody': { headFont: 'Inter', bodyFont: 'Inter', weight: 800, enter: 0.5, ease: 'power2.out', stagger: 0.1, blur: false },
};

/** Type sizes and the area where text may go (vertical: inside the band Reels/Shorts leave clear). */
function layout(format: VideoFormat) {
  if (format === 'vertical') return { stage: 'top:220px;left:90px;right:90px;height:1080px;', head: 104, sub: 44, card: 42, cardText: 32, stat: 230, imgW: 900, imgH: 820 };
  if (format === 'square') return { stage: 'top:90px;left:90px;right:90px;bottom:90px;', head: 86, sub: 38, card: 36, cardText: 28, stat: 190, imgW: 760, imgH: 600 };
  return { stage: 'top:90px;left:160px;right:160px;bottom:90px;', head: 96, sub: 40, card: 38, cardText: 28, stat: 210, imgW: 1200, imgH: 640 };
}

/** Scene start times snapped to the music's beats (each scene keeps at least 1.2 s). */
function timeline(scenes: Scene[], music: ComposeInput['music']): { starts: number[]; total: number } {
  const starts: number[] = [];
  let t = 0;
  for (const s of scenes) {
    starts.push(num(t));
    let end = t + s.duration;
    if (music?.beats.length) {
      const nearest = music.beats.reduce((best, b) => (Math.abs(b - end) < Math.abs(best - end) ? b : best), music.beats[0]);
      if (Math.abs(nearest - end) <= 0.35 && nearest - t >= 1.2) end = nearest;
    }
    t = end;
  }
  return { starts, total: num(t) };
}

function sceneFile(id: string, inner: string, css: string, script: string, w: number, h: number) {
  return `<template>
  <style>
    #root { position: absolute; inset: 0; }
    ${css}
  </style>
  <div id="root" data-composition-id="${id}" data-width="${w}" data-height="${h}">
${inner}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
${script}
    window.__timelines["${id}"] = tl;
  </script>
</template>
`;
}

export function composeVideo(input: ComposeInput): Composition {
  const sb = input.storyboard;
  const { width: W, height: H } = FORMAT_SIZE[sb.format];
  const L = layout(sb.format);
  const st = TONE_STYLE[sb.tone];
  const accent = input.colors[0] ?? '#7C5CFF';
  const accent2 = input.colors[1] ?? input.colors[0] ?? '#E2559C';
  const { starts, total } = timeline(sb.scenes, input.music);
  const files: Record<string, string> = {};

  const baseCss = `
    .stage { position: absolute; ${L.stage} display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 36px; text-align: center; }
    .head { font-family: "${st.headFont}"; font-weight: ${st.weight}; font-size: ${L.head}px; line-height: 1.04; color: #fff; letter-spacing: -0.02em; margin: 0; }
    .head em { font-style: normal; color: ${accent}; }
    .sub { font-family: "${st.bodyFont}"; font-weight: 500; font-size: ${L.sub}px; line-height: 1.3; color: rgba(255,255,255,0.78); margin: 0; max-width: 92%; }`;

  sb.scenes.forEach((s, i) => {
    const id = `s${i + 1}`;
    const dur = num((starts[i + 1] ?? total) - starts[i]);
    const end = num(dur - 0.02);
    let inner = '';
    let css = baseCss;
    let script = '';
    const clip = (elId: string, body: string, extra = '') => `    <div id="${elId}" class="clip stage" data-start="0" data-duration="${end}"${extra}>\n${body}\n    </div>`;

    if (s.type === 'hook') {
      // Word by word, last word in the accent colour.
      const words = (s.headline ?? '').split(/\s+/).filter(Boolean);
      const spans = words.map((w, n) => `<span id="${id}-w${n}" style="display:inline-block;margin:0 0.12em">${n === words.length - 1 ? `<em>${esc(w)}</em>` : esc(w)}</span>`).join(' ');
      inner = clip(`${id}-c`, `      <div id="${id}-in" style="display:flex;flex-direction:column;align-items:center;gap:36px"><h1 class="head">${spans}</h1>${s.text ? `<p id="${id}-sub" class="sub">${esc(s.text)}</p>` : ''}</div>`);
      words.forEach((_, n) => (script += `    tl.fromTo("#${id}-w${n}", { opacity: 0, y: 70, scale: 0.92 }, { opacity: 1, y: 0, scale: 1, duration: ${st.enter}, ease: "${st.ease}" }, ${num(0.04 + n * st.stagger)});\n`));
      if (s.text) script += `    tl.fromTo("#${id}-sub", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out" }, ${num(0.2 + words.length * st.stagger)});\n`;
      script += `    tl.to("#${id}-in", { opacity: 0, y: -40, duration: 0.22, ease: "power2.in" }, ${num(Math.max(0.6, end - 0.3))});\n`;
    } else if (s.type === 'image') {
      css += `
    .frame { width: ${L.imgW}px; height: ${L.imgH}px; border-radius: 40px; overflow: hidden; box-shadow: 0 40px 120px rgba(0,0,0,0.55), 0 0 0 2px rgba(255,255,255,0.08); background: #111; }
    .frame img { width: 100%; height: 100%; object-fit: cover; display: block; }`;
      const img = input.images[i];
      // Close to the frame's shape: fill it. Very different (a tall poster, a wide screenshot):
      // show it whole, so nothing important is cut off.
      const fit = img && Math.abs(Math.log(img.ratio / (L.imgW / L.imgH))) > 0.25 ? 'contain' : 'cover';
      inner = clip(
        `${id}-c`,
        `      <div id="${id}-in" style="display:flex;flex-direction:column;align-items:center;gap:40px">${s.headline ? `<h2 id="${id}-h" class="head" style="font-size:${Math.round(L.head * 0.72)}px">${esc(s.headline)}</h2>` : ''}<div id="${id}-f" class="frame">${img ? `<img id="${id}-img" src="${img.path}" alt="" style="object-fit:${fit}">` : ''}</div>${s.text ? `<p id="${id}-sub" class="sub">${esc(s.text)}</p>` : ''}</div>`,
      );
      if (s.headline) script += `    tl.fromTo("#${id}-h", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: ${st.enter}, ease: "${st.ease}" }, 0.02);\n`;
      script += `    tl.fromTo("#${id}-f", { opacity: 0, y: 80, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: ${num(st.enter + 0.1)}, ease: "${st.ease}" }, 0.1);\n`;
      if (img) script += `    tl.fromTo("#${id}-img", { scale: 1 }, { scale: 1.08, duration: ${end}, ease: "none" }, 0);\n`;
      if (s.text) script += `    tl.fromTo("#${id}-sub", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out" }, 0.45);\n`;
      script += `    tl.to("#${id}-in", { opacity: 0, y: -40, duration: 0.22, ease: "power2.in" }, ${num(Math.max(0.8, end - 0.3))});\n`;
    } else if (s.type === 'clip') {
      // The user's own footage, full frame and muted (the soundtrack plays over it), with the
      // headline low in the readable band over a dark fade.
      css += `
    .footage { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .scrim { position: absolute; left: 0; right: 0; bottom: 0; height: 60%; background: linear-gradient(to top, rgba(8,6,16,0.85), rgba(8,6,16,0)); }`;
      const clipSrc = input.clips[i];
      inner = clipSrc
        ? `    <video id="${id}-v" class="clip footage" src="${clipSrc}" data-start="0" data-duration="${end}" data-media-start="${num(s.clip_start ?? 0)}" muted playsinline data-track-index="1"></video>
    <div id="${id}-s" class="scrim" data-layout-ignore></div>`
        : '';
      if (s.headline) {
        inner += `
${clip(`${id}-c`, `      <h2 id="${id}-h" class="head" style="font-size:${Math.round(L.head * 0.78)}px;margin-top:auto">${esc(s.headline)}</h2>`, ' style="justify-content:flex-end;padding-bottom:40px"')}`;
        script += `    tl.fromTo("#${id}-h", { opacity: 0, y: 50 }, { opacity: 1, y: 0, duration: ${st.enter}, ease: "${st.ease}" }, 0.15);
`;
        script += `    tl.to("#${id}-h", { opacity: 0, y: -30, duration: 0.22, ease: "power2.in" }, ${num(Math.max(0.8, end - 0.3))});
`;
      }
    } else if (s.type === 'features') {
      css += `
    .cards { display: flex; flex-direction: ${sb.format === 'landscape' ? 'row' : 'column'}; gap: 28px; width: 100%; align-items: stretch; }
    .card { flex: 1; text-align: left; padding: 34px 38px; border-radius: 32px; background: rgba(255,255,255,0.07); border: 2px solid rgba(255,255,255,0.1); }
    .card b { display: block; font-family: "${st.headFont}"; font-weight: ${Math.min(st.weight, 800)}; font-size: ${L.card}px; color: #fff; margin-bottom: 10px; }
    .card b::before { content: ""; display: inline-block; width: 14px; height: 14px; border-radius: 50%; background: ${accent}; margin-right: 16px; vertical-align: middle; }
    .card span { font-family: "${st.bodyFont}"; font-size: ${L.cardText}px; line-height: 1.35; color: rgba(255,255,255,0.74); }`;
      const cards = (s.items ?? []).map((it, n) => {
        const [title, ...rest] = it.split(':');
        const text = rest.join(':').trim();
        return `<div id="${id}-k${n}" class="card"><b>${esc(title.trim())}</b>${text ? `<span>${esc(text)}</span>` : ''}</div>`;
      });
      inner = clip(`${id}-c`, `      <div id="${id}-in" style="display:flex;flex-direction:column;align-items:center;gap:44px;width:100%"><h2 id="${id}-h" class="head" style="font-size:${Math.round(L.head * 0.72)}px">${esc(s.headline ?? '')}</h2><div class="cards">${cards.join('')}</div></div>`);
      script += `    tl.fromTo("#${id}-h", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: ${st.enter}, ease: "${st.ease}" }, 0.02);\n`;
      cards.forEach((_, n) => (script += `    tl.fromTo("#${id}-k${n}", { opacity: 0, x: ${sb.format === 'landscape' ? 0 : -60}, y: ${sb.format === 'landscape' ? 60 : 0} }, { opacity: 1, x: 0, y: 0, duration: ${st.enter}, ease: "${st.ease}" }, ${num(0.3 + n * 0.32)});\n`));
      script += `    tl.to("#${id}-in", { opacity: 0, y: -40, duration: 0.22, ease: "power2.in" }, ${num(Math.max(1, end - 0.3))});\n`;
    } else if (s.type === 'stat') {
      css += `
    .stat { font-family: "${st.headFont}"; font-weight: ${st.weight}; font-size: ${L.stat}px; line-height: 1; color: ${accent}; margin: 0; letter-spacing: -0.03em; }`;
      const m = (s.value ?? '').match(/^([^\d]*)([\d][\d,]*(?:\.\d+)?)(.*)$/);
      inner = clip(`${id}-c`, `      <div id="${id}-in" style="display:flex;flex-direction:column;align-items:center;gap:28px"><p id="${id}-v" class="stat">${esc(s.value ?? '')}</p><h2 id="${id}-h" class="head" style="font-size:${Math.round(L.head * 0.62)}px">${esc(s.headline ?? '')}</h2></div>`);
      script += `    tl.fromTo("#${id}-v", { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1, duration: ${st.enter}, ease: "${st.ease}" }, 0.02);\n`;
      if (m) {
        const target = Number(m[2].replace(/,/g, ''));
        const decimals = (m[2].split('.')[1] ?? '').length;
        const commas = m[2].includes(',');
        script += `    const ${id}n = { v: 0 };
    tl.fromTo(${id}n, { v: 0 }, { v: ${target}, duration: ${num(Math.min(1.2, end * 0.5))}, ease: "power2.out", onUpdate: () => {
      const v = ${id}n.v.toFixed(${decimals});
      document.querySelector("#${id}-v").textContent = ${JSON.stringify(m[1])} + (${commas} ? Number(v).toLocaleString("en-US", { minimumFractionDigits: ${decimals}, maximumFractionDigits: ${decimals} }) : v) + ${JSON.stringify(m[3])};
    } }, 0.02);\n`;
      }
      script += `    tl.fromTo("#${id}-h", { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.45, ease: "power2.out" }, 0.35);\n`;
      script += `    tl.to("#${id}-in", { opacity: 0, y: -40, duration: 0.22, ease: "power2.in" }, ${num(Math.max(1, end - 0.3))});\n`;
    } else {
      // outro: logo, line, call to action. Holds to the end.
      css += `
    .logo { width: 220px; height: 220px; border-radius: 48px; background: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; box-shadow: 0 30px 80px rgba(0,0,0,0.45); }
    .logo img { width: 78%; height: 78%; object-fit: contain; }
    .logo i { font-style: normal; font-family: "${st.headFont}"; font-weight: 900; font-size: 120px; color: ${accent}; }
    .cta { font-family: "${st.bodyFont}"; font-weight: 700; font-size: ${L.sub}px; color: #fff; background: ${accent}; padding: 22px 46px; border-radius: 999px; margin: 0; }`;
      const logo = input.logo ? `<img src="${input.logo}" alt="">` : `<i>${esc((input.brandName ?? s.headline ?? 'P').trim().charAt(0).toUpperCase())}</i>`;
      inner = clip(`${id}-c`, `      <div id="${id}-in" style="display:flex;flex-direction:column;align-items:center;gap:44px"><div id="${id}-l" class="logo">${logo}</div><h2 id="${id}-h" class="head" style="font-size:${Math.round(L.head * 0.8)}px">${esc(s.headline ?? '')}</h2>${s.text ? `<p id="${id}-cta" class="cta">${esc(s.text)}</p>` : ''}</div>`);
      script += `    tl.fromTo("#${id}-l", { opacity: 0, scale: 0.6, rotation: -8 }, { opacity: 1, scale: 1, rotation: 0, duration: ${num(st.enter + 0.15)}, ease: "back.out(1.8)" }, 0.02);\n`;
      script += `    tl.fromTo("#${id}-h", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: ${st.enter}, ease: "${st.ease}" }, 0.3);\n`;
      if (s.text) script += `    tl.fromTo("#${id}-cta", { opacity: 0, y: 30, scale: 0.9 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: "back.out(1.6)" }, 0.6);\n`;
    }
    files[`compositions/${id}.html`] = sceneFile(id, inner, css, script, W, H);
  });

  const hosts = sb.scenes
    .map((_, i) => {
      const id = `s${i + 1}`;
      const dur = num((starts[i + 1] ?? total) - starts[i]);
      return `      <div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${starts[i]}" data-duration="${dur}" data-track-index="${i + 1}" data-track-kind="graphics" data-width="${W}" data-height="${H}" style="z-index:${i + 2}"></div>`;
    })
    .join('\n');

  const music = input.music
    ? `      <audio id="music" class="clip" src="${input.music.path}" data-start="0" data-duration="${total}" data-media-start="${num(input.music.offset)}" data-volume="0.85" data-fade-in="0.3" data-fade-out="1.4" data-track-index="20"></audio>`
    : '';

  files['index.html'] = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <script src="assets/gsap.min.js"></script>
    <style>
      body { margin: 0; background: #0b0816; }
      #bg { position: absolute; inset: 0; background: linear-gradient(160deg, #0d0a1a 0%, color-mix(in srgb, ${accent} 26%, #0d0a1a) 100%); z-index: 0; }
      #glow-a, #glow-b { position: absolute; border-radius: 50%; filter: blur(120px); opacity: 0.55; z-index: 1; }
      #glow-a { width: ${Math.round(W * 0.9)}px; height: ${Math.round(W * 0.9)}px; left: -${Math.round(W * 0.3)}px; top: -${Math.round(H * 0.1)}px; background: ${accent}; }
      #glow-b { width: ${Math.round(W * 0.8)}px; height: ${Math.round(W * 0.8)}px; right: -${Math.round(W * 0.3)}px; bottom: -${Math.round(H * 0.08)}px; background: ${accent2}; opacity: 0.35; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${W}" data-height="${H}">
      <div id="bg" data-layout-ignore></div>
      <div id="glow-a" data-layout-ignore data-layout-allow-overflow></div>
      <div id="glow-b" data-layout-ignore data-layout-allow-overflow></div>
${hosts}
${music}
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#glow-a", { x: 0, y: 0 }, { x: ${Math.round(W * 0.12)}, y: ${Math.round(H * 0.06)}, duration: ${total}, ease: "sine.inOut" }, 0);
      tl.fromTo("#glow-b", { x: 0, y: 0 }, { x: -${Math.round(W * 0.1)}, y: -${Math.round(H * 0.05)}, duration: ${total}, ease: "sine.inOut" }, 0);
      window.__timelines["main"] = tl;
    </script>
  </body>
</html>
`;
  return { files, duration: total, width: W, height: H, cuts: starts };
}
