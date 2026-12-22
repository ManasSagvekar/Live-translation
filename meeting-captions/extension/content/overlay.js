// Floating captions on the meeting page. Built with DOM calls only, inside a
// closed shadow root, so the page's styles and Trusted Types rules cannot break it.
(() => {
  if (globalThis.__meetingCaptions) return;
  globalThis.__meetingCaptions = true;

  const CSS = `
    :host { all: initial; }
    .box {
      position: fixed; margin: 0; padding: 0; border: 0; inset: auto; box-sizing: border-box;
      display: flex; flex-direction: column; overflow: hidden; color: #fff;
      min-width: 280px; min-height: 90px; max-width: 100vw; max-height: 100vh;
      /* Liquid glass over the meeting: it blurs the video behind it, and stays dark enough to read on. */
      background: linear-gradient(180deg, rgb(14 46 34 / .66), rgb(6 26 19 / .74)); border-radius: 22px;
      border: 1px solid rgb(255 255 255 / .16);
      backdrop-filter: blur(22px) saturate(1.7);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / .26), 0 12px 36px rgb(0 0 0 / .35);
      font-family: system-ui, "Segoe UI", sans-serif; line-height: 1.35;
      pointer-events: none;
    }
    /* Only the bar and the resize corner take clicks, so the meeting under the text stays usable. */
    .bar { display: flex; align-items: center; gap: 4px; padding: 6px 10px 6px 8px; pointer-events: auto; background: rgb(255 255 255 / .07); box-shadow: inset 0 -1px 0 rgb(255 255 255 / .08); flex: none; }
    .grip { flex: 1; min-width: 40px; height: 28px; cursor: grab; border-radius: 14px; display: flex; align-items: center; padding: 0 8px; font-size: 12px; color: #b4cfc1; touch-action: none; user-select: none; }
    .grip:active { cursor: grabbing; }
    button, select { font: 13px system-ui, "Segoe UI", sans-serif; color: #fff; background: transparent; border: 0; border-radius: 14px; height: 28px; min-width: 28px; padding: 0 8px; cursor: pointer; transition: background-color .2s; }
    select { max-width: 150px; background: rgb(255 255 255 / .1); box-shadow: inset 0 1px 0 rgb(255 255 255 / .18); }
    select option { background: #0c2a20; }
    button:hover, select:hover { background: rgb(255 255 255 / .16); }
    :focus-visible { outline: 2px solid #ffd447; outline-offset: -2px; }
    .text { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; justify-content: flex-end; gap: .4em; padding: 8px 16px 12px; font-size: var(--size, 22px); }
    .line { margin: 0; overflow-wrap: anywhere; }
    .who { color: #ffd447; font-size: .7em; font-weight: 600; margin-inline-end: .5em; }
    .translated .original { display: block; color: #b4cfc1; font-size: .72em; }
    .translated .main { display: block; }
    .partial { color: #d6e6dc; }
    .note { color: #b4cfc1; font-size: .75em; }
    .corner { position: absolute; right: 5px; bottom: 5px; width: 22px; height: 22px; cursor: nwse-resize; pointer-events: auto; touch-action: none;
      background: linear-gradient(135deg, transparent 55%, #86a896 55% 62%, transparent 62% 75%, #86a896 75% 82%, transparent 82%); }
  `;
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const send = (message) => chrome.runtime.sendMessage(message).catch(() => {});

  let ui = null;
  let finals = [];
  const partials = new Map();
  let status = { status: "connecting" };
  let fontSize = 22;

  function build({ overlayBox, languages }) {
    const host = make("div");
    const shadow = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];

    const grip = make("div", { className: "grip", tabIndex: 0, textContent: "Captions", title: "Drag to move, or use the arrow keys" });
    grip.setAttribute("role", "button");
    grip.setAttribute("aria-label", "Move captions with the arrow keys");
    const target = make("select", { title: "Translate to" });
    target.setAttribute("aria-label", "Translate to");
    target.append(new Option("No translation", ""), ...languages.map(({ code, name }) => new Option(name, code)));
    target.onchange = () => send({ type: "set-target", language: target.value });
    const size = (delta, label, text) => {
      const button = make("button", { textContent: text, title: label, onclick: () => send({ type: "set-font", fontSize: fontSize + delta }) });
      button.setAttribute("aria-label", label);
      return button;
    };
    const hide = make("button", { textContent: "Hide", title: "Hide this box. Captions continue in the side panel.", onclick: () => send({ type: "set-overlay" }) });
    // Inert, because otherwise the page could test for words in the captions with window.find().
    const text = make("div", { className: "text", inert: true });
    const corner = make("div", { className: "corner" });
    const box = make("div", { className: "box" },
      make("div", { className: "bar" }, grip, target, size(-2, "Smaller text", "A−"), size(2, "Larger text", "A+"), hide),
      text, corner);
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Meeting captions");
    // A manual popover sits in the top layer, above the meeting's own full-screen view.
    box.popover = "manual";
    shadow.append(box);
    document.documentElement.append(host);
    box.showPopover();
    ui = { host, box, text, target };

    const width = Math.min(760, innerWidth - 32);
    // The default spot clears the control bar at the bottom of Meet, Teams and Zoom.
    place(overlayBox ?? { width, height: 190, left: (innerWidth - width) / 2, top: innerHeight - 190 - 104 });

    drag(grip, (start, dx, dy) => ({ ...start, left: start.left + dx, top: start.top + dy }));
    drag(corner, (start, dx, dy) => ({ ...start, width: start.width + dx, height: start.height + dy }));
    grip.onkeydown = (event) => {
      const move = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
      if (!move) return;
      event.preventDefault();
      event.stopPropagation();
      const now = measure();
      place({ ...now, left: now.left + move[0], top: now.top + move[1] });
      save();
    };
  }

  const measure = () => {
    const { left, top, width, height } = ui.box.getBoundingClientRect();
    return { left, top, width, height };
  };
  const save = () => send({ type: "save-overlay-box", box: measure() });
  function place({ left, top, width, height }) {
    width = Math.min(Math.max(280, width), innerWidth);
    height = Math.min(Math.max(90, height), innerHeight);
    Object.assign(ui.box.style, {
      width: `${width}px`,
      height: `${height}px`,
      left: `${Math.min(Math.max(0, left), innerWidth - width)}px`,
      top: `${Math.min(Math.max(0, top), innerHeight - height)}px`,
    });
  }
  function drag(handle, next) {
    handle.onpointerdown = (down) => {
      down.preventDefault();
      handle.focus?.();
      handle.setPointerCapture(down.pointerId);
      const start = measure();
      handle.onpointermove = (move) => place(next(start, move.clientX - down.clientX, move.clientY - down.clientY));
      handle.onpointerup = handle.onpointercancel = () => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        save();
      };
    };
  }

  function line(item, partial) {
    const translated = item.translation?.text;
    const main = make("span", { className: "main", dir: "auto", textContent: translated || item.text });
    const node = make("p", { className: `line${translated ? " translated" : ""}${partial ? " partial" : ""}${item.kind === "gap" ? " note" : ""}` });
    if (item.speaker && item.speaker !== "Meeting") node.append(make("span", { className: "who", textContent: item.speaker }));
    if (translated) {
      const original = make("span", { className: "original", dir: "auto", textContent: item.text });
      // Keep both lines on the same side even when one reads right to left.
      original.style.textAlign = /^(ar|fa|he|ur)/.test(item.translation.language) ? "right" : "left";
      node.append(original);
    }
    node.append(main);
    return node;
  }

  function render() {
    if (!ui) return;
    const lines = [...finals.map((u) => line(u)), ...[...partials.values()].map((p) => line(p, true))];
    if (status.status === "reconnecting") lines.push(make("p", { className: "line note", textContent: status.message }));
    else if (!lines.length) {
      lines.push(make("p", { className: "line note", textContent: status.status === "live" ? "Listening. Captions appear when someone speaks." : "Connecting…" }));
    }
    ui.text.replaceChildren(...lines);
  }

  function onEvent(event) {
    if (event.type === "partial") partials.set(event.channel, event);
    else if (event.type === "final") {
      partials.delete(event.utterance.channel);
      finals = [...finals, event.utterance].slice(-6);
    } else if (event.type === "translation") {
      finals = finals.map((u) => (u.id === event.id ? { ...u, translation: event } : u));
    } else if (event.type === "status") {
      status = event;
      if (event.status === "reconnecting") partials.clear();
    }
    render();
  }

  const setFont = (value) => {
    fontSize = value;
    ui?.box.style.setProperty("--size", `${value}px`);
  };

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "overlay-init") {
      if (!ui) build(message);
      status = message.status;
      ui.target.value = message.targetLanguage;
      setFont(message.fontSize);
      render();
    } else if (message.type === "overlay-remove") {
      ui?.host.remove();
      ui = null;
      finals = [];
      partials.clear();
      status = { status: "connecting" };
    } else if (message.type === "overlay-event") onEvent(message.event);
    else if (message.type === "overlay-font") setFont(message.fontSize);
    else if (message.type === "overlay-target" && ui) ui.target.value = message.language;
  });

  // Going full screen puts the meeting above us; showing the popover again puts us back on top.
  document.addEventListener("fullscreenchange", () => {
    if (!ui) return;
    ui.box.hidePopover();
    ui.box.showPopover();
  });
  addEventListener("resize", () => ui && place(measure()));
})();
