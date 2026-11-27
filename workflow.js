const byName = new Map(skills.map(([name, ...info]) => [name, info]));
const nodeByName = new Map();
const search = document.querySelector("#query");
const extras = document.querySelector("#extras");
const grid = document.querySelector("#phases");
const panel = document.querySelector("#skill-panel");
const panelTitle = document.querySelector("#panel-title");
const panelTags = document.querySelector("#panel-tags");
const panelBody = document.querySelector("#panel-body");
const toggle = document.querySelector("#panel-toggle");
const copy = document.querySelector("#copy-example");
const copyText = document.querySelector("#copy-text");
const result = document.querySelector("#result");
const smallScreen = matchMedia("(max-width: 680px)");
let active = null;
let pinned = false;
let previewTimer;
let closeTimer;
let restoringFocus = false;

function element(tag, className, content) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (content !== undefined) el.textContent = content;
  return el;
}

function svg(markup, viewBox) {
  const graphic = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  graphic.setAttribute("viewBox", viewBox);
  graphic.setAttribute("aria-hidden", "true");
  graphic.innerHTML = markup;
  return graphic;
}

function skillName(id) {
  return id.slice(id.indexOf(":") + 1);
}

function makeNode(name, phase, isStart) {
  const [short, when, what, steps, example] = byName.get(name);
  const button = element("button", "skill-node");
  button.type = "button";
  button.dataset.skill = name;
  button.dataset.search = [name, short, when, what, steps, example, phase.title].join(" ").toLowerCase();
  button.setAttribute("aria-controls", "skill-panel");
  button.setAttribute("aria-expanded", "false");
  const shape = element("span", "shape");
  shape.setAttribute("aria-hidden", "true");
  button.append(shape, element("strong", "", skillName(name)), element("span", "short", short));
  if (isStart) button.append(element("span", "start", "入口"));
  nodeByName.set(name, { button, phase });

  button.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch" || pinned) return;
    clearTimeout(closeTimer);
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => openPanel(name), 120);
  });
  button.addEventListener("pointerleave", () => {
    clearTimeout(previewTimer);
    if (active === name) queueClose();
  });
  button.addEventListener("focus", () => {
    if (!restoringFocus && !pinned && button.matches(":focus-visible")) openPanel(name);
  });
  button.addEventListener("blur", (event) => {
    if (!panel.contains(event.relatedTarget) && active === name) queueClose();
  });
  button.addEventListener("click", (event) => {
    if (active === name && pinned) {
      closePanel(true);
      return;
    }
    openPanel(name, true);
    if (event.detail === 0 || smallScreen.matches) panelTitle.focus({ preventScroll: true });
  });
  button.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openPanel(name, true);
      panelTitle.focus({ preventScroll: true });
    }
  });
  return button;
}

function buildMap() {
  phases.forEach((phase, index) => {
    const lane = element("div", "lane");
    lane.style.setProperty("--lane", phase.color);
    const head = element("div", "phase-head");
    const labels = element("div");
    labels.append(element("h2", "", phase.title), element("small", "", "阶段 " + (index + 1) + " · " + phase.sub));
    head.append(svg(phase.icon, "0 0 24 24"), labels);
    lane.append(head);

    phase.sections.forEach(([title, ...rows], groupIndex) => {
      const group = element("div", "node-group");
      if (groupIndex >= phase.extraAt) group.dataset.extra = "";
      group.append(element("h3", "", title));
      for (const row of rows) {
        const flow = row.length > 2;
        const layout = element("div", row.length === 2 ? "node-row pair" : "node-row");
        if (flow) layout.style.gap = "0";
        row.forEach((item, index) => {
          if (flow && index % 2 === 1) {
            const edge = element("div", "edge");
            edge.dataset.from = row[index - 1];
            edge.dataset.to = row[index + 1];
            edge.append(svg('<path d="M5 1v18m-3-4 3 4 3-4"/>', "0 0 10 22"), element("span", "", item));
            layout.append(edge);
          } else {
            layout.append(makeNode(item, phase, flow && index === 0));
          }
        });
        group.append(layout);
      }
      lane.append(group);
      if (phase.gate && groupIndex === phase.extraAt - 1) {
        const gate = element("p", "gate");
        gate.append(element("b", "", phase.gate[0]), "　" + phase.gate[1]);
        lane.append(gate);
      }
    });
    lane.append(element("p", "lane-empty", "此阶段无匹配" + family.unit));
    grid.append(lane);
  });
}

function filterMap() {
  const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const showExtras = extras.getAttribute("aria-pressed") === "true";
  let visible = 0;
  for (const lane of grid.querySelectorAll(".lane")) {
    let count = 0;
    for (const group of lane.querySelectorAll(".node-group")) {
      const showGroup = showExtras || terms.length > 0 || !group.hasAttribute("data-extra");
      let groupCount = 0;
      for (const node of group.querySelectorAll(".skill-node")) {
        node.hidden = !showGroup || !terms.every((term) => node.dataset.search.includes(term));
        if (!node.hidden) groupCount++;
      }
      for (const edge of group.querySelectorAll(".edge")) {
        edge.hidden = nodeByName.get(edge.dataset.from).button.hidden || nodeByName.get(edge.dataset.to).button.hidden;
      }
      for (const row of group.querySelectorAll(".node-row")) {
        row.hidden = !row.querySelector(".skill-node:not([hidden])");
      }
      group.hidden = groupCount === 0;
      count += groupCount;
    }
    lane.querySelector(".lane-empty").hidden = count > 0;
    const gate = lane.querySelector(".gate");
    if (gate) gate.hidden = terms.length > 0;
    visible += count;
  }
  const folded = skills.length - visible;
  result.textContent = terms.length ? "找到 " + visible + " 个" + family.unit : "显示 " + visible + " / " + skills.length + " 个" + family.unit;
  extras.textContent = showExtras ? "收起按需" + family.unit : terms.length ? "展开按需" + family.unit : "展开按需" + family.unit + "（" + folded + "）";
  if (active && nodeByName.get(active).button.hidden) closePanel();
}

function section(title, preview, content) {
  const box = element("details");
  const header = element("summary");
  header.append(element("span", "panel-label", title), element("span", "panel-preview", preview));
  const body = element("div", "panel-copy");
  body.append(content);
  box.append(header, body);
  return box;
}

function renderPanel(name) {
  const [short, when, what, steps, example, next] = byName.get(name);
  const displayName = skillName(name);
  const { phase } = nodeByName.get(name);
  panel.style.setProperty("--lane", phase.color);
  panelTitle.textContent = displayName;
  copy.textContent = "复制调用示例";
  copyText.hidden = true;
  const tags = [short, phase.title, family.label];
  panelTags.replaceChildren(...tags.map((tag) => element("span", "", tag)));
  const triggers = element("div", "panel-when");
  for (const text of when.split("｜")) triggers.append(element("div", "", text));
  const method = element("ol");
  for (const step of steps.split("｜")) method.append(element("li", "", step));
  const details = element("div", "panel-details");
  details.append(section("怎么用", steps.split("｜")[0], method), section("项目示例", example, example));
  if (next.length) {
    const related = element("div", "panel-next");
    for (const skill of next) {
      const jump = element("button", "control", skillName(skill));
      jump.type = "button";
      jump.addEventListener("click", () => jumpTo(skill));
      related.append(jump);
    }
    details.append(section("接下来可用", next.map(skillName).join(" · "), related));
  }
  const source = element("a", "", "查看" + family.unit + "原文");
  source.href = family.source(displayName);
  source.target = "_blank";
  source.rel = "noopener";
  details.append(section("来源", family.label, source));
  panelBody.replaceChildren(
    element("h3", "panel-label", "什么时候用"), triggers,
    element("h3", "panel-label", "它做什么"), element("p", "panel-what", what),
    details
  );
  details.addEventListener("toggle", () => {
    toggle.textContent = details.querySelector("details:not([open])") ? "全部展开" : "全部收起";
    if (active) placePanel();
  }, true);
  toggle.textContent = "全部展开";
  panel.scrollTop = 0;
}

function placePanel() {
  if (!active) return;
  if (smallScreen.matches) {
    panel.style.left = "10px";
    panel.style.top = "auto";
    panel.style.bottom = "10px";
    return;
  }
  panel.style.bottom = "auto";
  const bounds = nodeByName.get(active).button.getBoundingClientRect();
  const gap = 9;
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const right = bounds.right + gap;
  const left = bounds.left - width - gap;
  const fitRight = right + width < innerWidth - gap;
  const fitLeft = left >= gap;
  const x = fitRight ? right : fitLeft ? left : Math.max(gap, Math.min(bounds.left, innerWidth - width - gap));
  const y = fitRight || fitLeft ? bounds.top - 10 : bounds.bottom + gap;
  panel.style.left = x + "px";
  panel.style.top = Math.max(gap, Math.min(y, innerHeight - height - gap)) + "px";
}

function openPanel(name, lock = false) {
  clearTimeout(previewTimer);
  clearTimeout(closeTimer);
  if (active !== name) {
    if (active) nodeByName.get(active).button.setAttribute("aria-expanded", "false");
    active = name;
    renderPanel(name);
  }
  pinned = lock;
  panel.hidden = false;
  nodeByName.get(name).button.setAttribute("aria-expanded", "true");
  placePanel();
}

function closePanel(returnFocus = false) {
  clearTimeout(previewTimer);
  clearTimeout(closeTimer);
  if (!active) return;
  const { button } = nodeByName.get(active);
  button.setAttribute("aria-expanded", "false");
  active = null;
  pinned = false;
  panel.hidden = true;
  if (returnFocus && !button.hidden) {
    restoringFocus = true;
    button.focus({ preventScroll: true });
    restoringFocus = false;
  }
}

function queueClose() {
  if (pinned) return;
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    if (!active) return;
    const { button } = nodeByName.get(active);
    if (!pinned && !panel.matches(":hover") && !panel.contains(document.activeElement) &&
        !button.matches(":hover") && !button.matches(":focus-visible")) closePanel();
  }, 290);
}

function jumpTo(name) {
  const { button } = nodeByName.get(name);
  if (button.hidden) {
    search.value = "";
    if (button.closest("[data-extra]")) extras.setAttribute("aria-pressed", "true");
    filterMap();
  }
  button.scrollIntoView({ block: "nearest", inline: "nearest" });
  openPanel(name, true);
  panelTitle.focus({ preventScroll: true });
}

search.addEventListener("input", filterMap);
extras.addEventListener("click", () => {
  const pressed = extras.getAttribute("aria-pressed") === "true";
  extras.setAttribute("aria-pressed", String(!pressed));
  filterMap();
});
panel.addEventListener("pointerenter", () => clearTimeout(closeTimer));
panel.addEventListener("pointerleave", queueClose);
panel.addEventListener("focusout", queueClose);
panel.addEventListener("pointerdown", () => { pinned = true; });
async function writeClipboard(prompt) {
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(prompt);
    return true;
  } catch (error) {
    if (error.name !== "NotAllowedError" && error.name !== "SecurityError") throw error;
    return false;
  }
}

function copySelectedText(field, button) {
  field.focus({ preventScroll: true });
  field.select();
  const copied = document.execCommand?.("copy") === true;
  if (copied) button.focus({ preventScroll: true });
  return copied;
}

document.querySelector("#common-flow").addEventListener("click", async (event) => {
  const skillButton = event.target.closest("[data-flow-skill]");
  if (skillButton) {
    jumpTo(skillButton.dataset.flowSkill);
    return;
  }
  const button = event.target.closest(".flow-copy");
  if (!button) return;
  const field = button.closest(".flow-example").querySelector(".flow-prompt");
  let copied = await writeClipboard(field.textContent);
  if (!copied) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(field);
    selection.removeAllRanges();
    selection.addRange(range);
    copied = document.execCommand?.("copy") === true;
    if (copied) selection.removeAllRanges();
  }
  button.textContent = copied ? "已复制" : "请手动复制";
});

copy.addEventListener("click", async () => {
  const id = active;
  if (!id) return;
  pinned = true;
  const example = byName.get(id)[4];
  const prompt = example.replace("用 " + skillName(id) + " ", () => "用 $" + id + " ");
  let copied = await writeClipboard(prompt);
  if (active !== id) return;
  if (!copied) {
    copyText.value = prompt;
    copyText.hidden = false;
    copied = copySelectedText(copyText, copy);
  }
  copyText.hidden = copied;
  copy.textContent = copied ? "已复制" : "请手动复制";
  placePanel();
});
toggle.addEventListener("click", () => {
  pinned = true;
  const rows = [...panelBody.querySelectorAll("details")];
  const open = rows.some((row) => !row.open);
  rows.forEach((row) => { row.open = open; });
  placePanel();
});
document.querySelector("#panel-close").addEventListener("click", () => closePanel(true));
document.addEventListener("pointerdown", (event) => {
  if (active && !panel.contains(event.target) && !event.target.closest(".skill-node")) closePanel();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && active) {
    event.preventDefault();
    closePanel(panel.contains(document.activeElement) || document.activeElement.closest(".skill-node") !== null);
  }
});
addEventListener("resize", placePanel);
addEventListener("scroll", (event) => {
  if (!(event.target instanceof Node) || !panel.contains(event.target)) placePanel();
}, true);

buildMap();
filterMap();
