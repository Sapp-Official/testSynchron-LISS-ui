/**
 * The secret word. The ring's dots (or the logo's) get up, cross the page, spell it out, and go home.
 * Drawn once on a canvas over everything, and gone when it's finished.
 */
const VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a; // where it lives, where it goes
layout(location = 1) in vec4 b; // place along the word, then three randoms
uniform vec2 uView;
uniform float uDpr, uTime, uLeave, uSize;
out float vA;
out float vLit;
const float PI = 3.14159265;
float ease(float x) { x = clamp(x, 0., 1.); return x * x * x * (x * (x * 6. - 15.) + 10.); }

void main() {
  float there = ease((uTime - .1 - b.x * .55 - b.y * .4) / 1.25);
  float back = ease((uTime - uLeave - b.x * .3 - b.z * .35) / 1.05);
  float t = there * (1. - back);
  vec2 path = a.zw - a.xy;
  float bend = sin(PI * t) * (.1 + .3 * b.w) * (back > 0. ? -1. : 1.);
  vec2 at = mix(a.xy, a.zw, t) + vec2(-path.y, path.x) * bend * .55;
  at += vec2(sin(uTime * 1.7 + b.y * 40.), cos(uTime * 1.3 + b.z * 40.)) * mix(1.4, .55, t);
  float sweep = exp(-pow((b.x - (uTime - 1.95) / .8) * 5., 2.));
  vLit = clamp(smoothstep(0., .5, 1. - t) * .75 + sweep, 0., 1.);
  float seen = smoothstep(0., .25, uTime) * smoothstep(1., .82, back);
  vA = seen * mix(.55 + .45 * b.z, 1., sweep) * mix(.8, 1., t);
  gl_Position = vec4(at.x / uView.x * 2. - 1., 1. - at.y / uView.y * 2., 0., 1.);
  gl_PointSize = max(1., uSize * (.75 + .75 * b.w * b.w) * (1. + sweep * .5) * uDpr);
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
in float vA;
in float vLit;
uniform vec3 uInk, uAccent;
out vec4 outCol;
void main() {
  float al = vA * smoothstep(1., .45, length(gl_PointCoord - .5) * 2.);
  outCol = vec4(mix(uInk, uAccent, vLit) * al, al);
}`;

const HOLD = 2.95;
export const SPELL_SECONDS = 4.7;

const rgb = (colour) => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
};

/** Every point the word covers, on screen. */
const pointsOf = (word, w, h) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h * 0.6) });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const family = getComputedStyle(document.body).fontFamily;
    const font = (size) => `600 ${size}px ${family}`;
    ctx.font = font(100);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '-4px';
    const size = Math.min((Math.min(w * 0.84, 980) / ctx.measureText(word).width) * 100, h * 0.3);
    ctx.font = font(size);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${-size * 0.04}px`;
    const wide = ctx.measureText(word).width;
    const left = (w - wide) / 2;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(word, left, canvas.height / 2 + size * 0.24);
    const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const ink = [];
    for (let i = 3, n = 0; i < data.length; i += 4, n++) if (data[i] > 120) ink.push(n);
    return { ink, width, left, wide, top: h * 0.46 - canvas.height / 2 };
};

/** Where the dots come from: five arcs, wherever the ring or the logo is. */
const arcsAt = (box) => {
    const R = (box.width / 2) / 1.144;
    return () => {
        const arc = Math.floor(Math.random() * 5);
        const angle = ((36 + 72 * arc + (Math.random() * 2 - 1) * 25) * Math.PI) / 180;
        const out = R * (1 + (Math.random() * 2 - 1) * 0.13);
        return [box.left + box.width / 2 + Math.sin(angle) * out, box.top + box.height / 2 - Math.cos(angle) * out];
    };
};

/** False where it can't be drawn, and then nothing happens at all. */
export const spell = (word, onDone) => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, failIfMajorPerformanceCaveat: true });
    const program = gl?.createProgram();
    if (!gl || !program) return false;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;

    const [w, h] = [window.innerWidth, window.innerHeight];
    const seen = (el) => { const box = el?.getBoundingClientRect(); return box && box.width > 0 && box.bottom > 0 && box.top < h ? box : null; };
    const dial = seen(document.querySelector('.now-dial__ring'));
    const logo = [...document.querySelectorAll('.wind-up img')].map(seen).find(Boolean);
    const home = dial ?? logo ?? new DOMRect(w / 2 - 20, h, 40, 40);
    const { ink, width, left, wide, top } = pointsOf(word, w, h);
    if (!ink.length) return false;
    const count = Math.min(15_000, Math.max(3_500, Math.round(ink.length / (w < 700 ? 2.4 : 5))));
    const place = arcsAt(home);
    const data = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
        const n = ink[Math.floor(Math.random() * ink.length)];
        const [x, y] = [(n % width) + Math.random(), Math.floor(n / width) + Math.random()];
        data.set([...place(), x, top + y, (x - left) / wide, Math.random(), Math.random(), Math.random()], i * 8);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const at of [0, 1]) {
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, at * 16);
    }

    const root = document.documentElement;
    const layer = document.createElement('div');
    layer.className = 'spelling';
    layer.setAttribute('aria-hidden', 'true');
    layer.append(canvas);
    document.body.append(layer);
    root.dataset.spelling = '';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    const at = (name) => gl.getUniformLocation(program, name);
    const style = getComputedStyle(root);
    const accent = style.getPropertyValue('--color-accent').trim().split(/\s+/).map(Number);
    const accentColour = accent.length === 3 ? `hsl(${accent[0]} ${accent[1]}% ${accent[2]}%)` : '#3b82f6';
    gl.uniform2f(at('uView'), w, h);
    gl.uniform1f(at('uDpr'), dpr);
    gl.uniform1f(at('uSize'), w < 700 ? 1.35 : 1.75);
    gl.uniform3fv(at('uInk'), rgb(getComputedStyle(document.body).color));
    gl.uniform3fv(at('uAccent'), rgb(accentColour));
    const [uTime, uLeave] = [at('uTime'), at('uLeave')];

    let leave = HOLD;
    let time = 0;
    let last = performance.now();
    let raf = 0;
    const hurry = () => { leave = Math.min(leave, Math.max(time, 1.2)); };
    const events = ['pointerdown', 'keydown', 'wheel'];
    const listen = setTimeout(() => events.forEach((type) => window.addEventListener(type, hurry, { passive: true })), 400);
    const end = () => {
        cancelAnimationFrame(raf);
        clearTimeout(listen);
        events.forEach((type) => window.removeEventListener(type, hurry));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        layer.remove();
        delete root.dataset.spelling;
        onDone();
    };
    const draw = (now) => {
        time += Math.min(0.05, (now - last) / 1000);
        last = now;
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uTime, time);
        gl.uniform1f(uLeave, leave);
        gl.drawArrays(gl.POINTS, 0, count);
        if (time > leave + 0.35 && !layer.dataset.leaving) layer.dataset.leaving = '';
        if (time > leave + 1.25) delete root.dataset.spelling;
        if (time > leave + SPELL_SECONDS - HOLD) return end();
        raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return true;
};
