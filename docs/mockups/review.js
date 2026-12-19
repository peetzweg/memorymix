// The comparison sheet around the mockups: scaling, picking, the large view. Not part of the app.
(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const root = document.documentElement;
  const FRAME = ".tv, .ph, .strip";

  // Screens are drawn at real size (a TV 1920 wide, a phone 390) and scaled to the room they get.
  const fit = (frame) => {
    const real = frame.classList.contains("ph") ? 390 : 1920;
    frame.firstElementChild.style.transform = "scale(" + frame.clientWidth / real + ")";
  };
  const sizes = new ResizeObserver((entries) => entries.forEach((entry) => fit(entry.target)));
  $$(FRAME).forEach((frame) => {
    fit(frame);
    sizes.observe(frame);
  });

  // Everything with a code can be picked. Those with a screen can also be opened large.
  const cells = $$("[data-code]");
  const byCode = new Map(cells.map((cell) => [cell.dataset.code, cell]));
  cells.forEach((cell) => {
    const frame = $(FRAME, cell);
    if (!frame) return;
    frame.tabIndex = 0;
    frame.setAttribute("role", "button");
    frame.setAttribute("aria-label", "Show " + cell.dataset.code + " large");
  });

  // Picks and hidden looks survive a reload, where the browser allows it.
  const KEY = "memory-mix-" + (document.body.dataset.sheet || "looks-v1"); // one set of picks per page
  const state = { picks: [], hidden: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved) {
      state.picks = (saved.picks || []).filter((code) => byCode.has(code));
      state.hidden = (saved.hidden || []).filter((dir) => "abcd".includes(dir));
    }
  } catch {}
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {}
  };

  const list = $("#r-list");
  const copyButton = $("#r-copy");
  const clearButton = $("#r-clear");
  const stage = $("#r-stage");
  const stageBody = $("#r-stage-body");
  const stagePick = $("#r-stage-pick");
  let current = null;

  // Picks are always listed in page order, whatever order they were clicked in.
  const ordered = () => cells.map((cell) => cell.dataset.code).filter((code) => state.picks.includes(code));

  const paint = () => {
    cells.forEach((cell) => {
      const on = state.picks.includes(cell.dataset.code);
      cell.classList.toggle("is-picked", on);
      $(".r-code", cell).setAttribute("aria-pressed", String(on));
    });
    const codes = ordered();
    list.textContent = codes.length ? codes.join("  ") : "Nothing picked yet. Click a code, or just write the codes in the chat.";
    list.classList.toggle("is-empty", !codes.length);
    copyButton.disabled = !codes.length;
    clearButton.disabled = !codes.length;
    if (current) stagePick.setAttribute("aria-pressed", String(state.picks.includes(current.dataset.code)));
  };

  const toggle = (code) => {
    const cell = byCode.get(code);
    if (!cell) return;
    const on = !state.picks.includes(code);
    // A question takes one answer; a screen row may take several.
    const question = cell.dataset.one;
    if (on && question) state.picks = state.picks.filter((other) => byCode.get(other).dataset.one !== question);
    state.picks = on ? [...state.picks, code] : state.picks.filter((other) => other !== code);
    save();
    paint();
  };

  // ---- How many screens sit side by side ----
  const layout = () => {
    const looks = 4 - state.hidden.length;
    const width = root.clientWidth;
    root.style.setProperty("--tv-cols", width >= 1500 ? looks : Math.min(looks, width >= 700 ? 2 : 1));
    root.style.setProperty("--ph-cols", width >= 900 ? looks : Math.min(looks, 2));
    root.style.setProperty("--q-cols", width >= 1500 ? 4 : width >= 700 ? 2 : 1);
    root.style.setProperty("--three", width >= 1500 ? 3 : width >= 700 ? 2 : 1);
    root.style.setProperty("--two", width >= 700 ? 2 : 1);
  };
  addEventListener("resize", layout);

  const hideButtons = $$("[data-hide]");
  const applyHidden = () => {
    for (const dir of "abcd") root.classList.toggle("hide-" + dir, state.hidden.includes(dir));
    hideButtons.forEach((button) => {
      const off = state.hidden.includes(button.dataset.hide);
      button.textContent = off ? "Show again" : "Hide this look";
      button.setAttribute("aria-pressed", String(off));
    });
    layout();
  };
  hideButtons.forEach((button) =>
    button.addEventListener("click", () => {
      const dir = button.dataset.hide;
      const off = state.hidden.includes(dir);
      if (!off && state.hidden.length >= 3) return; // one look always stays
      state.hidden = off ? state.hidden.filter((other) => other !== dir) : [...state.hidden, dir];
      save();
      applyHidden();
    }),
  );

  // ---- The bar at the bottom ----
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
    const box = document.createElement("textarea");
    box.value = text;
    box.style.cssText = "position:fixed;opacity:0";
    document.body.append(box);
    box.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    box.remove();
    return ok;
  };
  copyButton.addEventListener("click", async () => {
    const ok = await copy(ordered().join(", "));
    copyButton.textContent = ok ? "Copied" : "Select and copy";
    setTimeout(() => (copyButton.textContent = "Copy"), 1600);
  });
  clearButton.addEventListener("click", () => {
    state.picks = [];
    save();
    paint();
  });
  $("#r-suggest").addEventListener("click", () => {
    state.picks = cells.filter((cell) => cell.hasAttribute("data-sug")).map((cell) => cell.dataset.code);
    save();
    paint();
  });

  // ---- One screen large ----
  const shown = (cell) => cell.offsetParent !== null;
  const grid = () =>
    $$(".r-cells")
      .map((row) => $$("[data-code]", row).filter((cell) => $(FRAME, cell) && shown(cell)))
      .filter((row) => row.length);

  const show = (cell) => {
    current = cell;
    const old = stageBody.firstElementChild;
    if (old) sizes.unobserve(old);
    const big = $(FRAME, cell).cloneNode(true);
    for (const name of ["tabindex", "role", "aria-label"]) big.removeAttribute(name);
    stageBody.replaceChildren(big);
    stagePick.textContent = cell.dataset.code;
    $("#r-stage-title").textContent = cell.dataset.title;
    $("#r-stage-cap").textContent = $(".r-cap", cell).textContent;
    if (!stage.open) {
      stage.showModal();
      root.style.overflow = "hidden";
    }
    fit(big);
    sizes.observe(big);
    stageBody.focus();
    paint();
  };

  // Left and right change the look (or the answer), up and down change the screen.
  const step = (dx, dy) => {
    if (!current) return;
    const rows = grid();
    const r = rows.findIndex((row) => row.includes(current));
    if (r < 0) return;
    const c = rows[r].indexOf(current);
    if (dx) return show(rows[r][(c + dx + rows[r].length) % rows[r].length]);
    const next = rows[r + dy];
    if (!next) return;
    const sameLook = next.find((cell) => cell.dataset.dir && cell.dataset.dir === current.dataset.dir);
    show(sameLook || next[Math.min(c, next.length - 1)]);
  };

  document.addEventListener("click", (event) => {
    if (stage.contains(event.target)) return;
    const cell = event.target.closest("[data-code]");
    if (!cell) return;
    if (event.target.closest(".r-code")) toggle(cell.dataset.code);
    else if (event.target.closest(FRAME)) show(cell);
  });
  document.addEventListener("keydown", (event) => {
    if (stage.open || (event.key !== "Enter" && event.key !== " ")) return;
    if (!(event.target instanceof Element) || !event.target.matches(FRAME)) return;
    const cell = event.target.closest("[data-code]");
    if (!cell) return;
    event.preventDefault();
    show(cell);
  });

  stage.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (move) {
      event.preventDefault();
      step(move[0], move[1]);
    } else if (event.key === "p" || event.key === "P") {
      event.preventDefault();
      if (current) toggle(current.dataset.code);
    }
  });
  stage.addEventListener("click", (event) => {
    if (event.target === stage || event.target === stageBody) stage.close();
  });
  stage.addEventListener("close", () => {
    root.style.overflow = "";
    const old = stageBody.firstElementChild;
    if (old) sizes.unobserve(old);
    stageBody.replaceChildren();
    current = null;
  });
  stagePick.addEventListener("click", () => current && toggle(current.dataset.code));
  $("#r-prev").addEventListener("click", () => step(-1, 0));
  $("#r-next").addEventListener("click", () => step(1, 0));
  $("#r-close").addEventListener("click", () => stage.close());

  applyHidden();
  paint();
})();
