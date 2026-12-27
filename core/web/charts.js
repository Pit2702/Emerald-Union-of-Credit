const EUCCharts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const PALETTE = ["#0f6742", "#c9a54e", "#1d5598", "#8a6a24", "#7a9c8a", "#a32626", "#178052", "#6b5aa6"];

  function svg(tag, attrs, ...children) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      node.setAttribute(key, String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function text(x, y, value, attrs) {
    return svg("text", { x, y, "font-size": 15, fill: "#48594f", "font-family": "Arial, Tahoma, sans-serif", ...(attrs || {}) }, value);
  }

  function shortMoney(cents) {
    const abs = Math.abs(cents) / 100;
    const sign = cents < 0 ? "-" : "";
    if (abs >= 1000000) return sign + "$" + (abs / 1000000).toFixed(1) + "M";
    if (abs >= 1000) return sign + "$" + (abs / 1000).toFixed(abs >= 10000 ? 0 : 1) + "k";
    return sign + "$" + Math.round(abs);
  }

  function empty(textValue) {
    return EUC.el("p", { class: "chart-empty muted", text: textValue });
  }

  function legend(items) {
    const box = EUC.el("div", { class: "chart-legend" });
    for (const item of items) {
      box.append(EUC.el("span", { class: "chart-key" },
        EUC.el("span", { class: "swatch", style: "background:" + item.color }),
        EUC.el("span", { text: item.label })));
    }
    return box;
  }

  function line({ points, height = 200, color = PALETTE[0], label = "Balance over time" }) {
    const valid = (points || []).filter((p) => Number.isFinite(p.value));
    if (!valid.length) return empty("No activity yet. The chart appears after the first transaction.");
    const W = 640;
    const H = height;
    const padL = 58;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const values = valid.map((p) => p.value);
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min > 0) min = 0;
    if (max === min) max = min + 100;
    const pad = (max - min) * 0.08;
    min -= pad;
    max += pad;
    const px = (i) => padL + (valid.length === 1 ? (W - padL - padR) / 2 : (i * (W - padL - padR)) / (valid.length - 1));
    const py = (v) => padT + ((max - v) / (max - min)) * (H - padT - padB);
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img", "aria-label": label });
    for (let i = 0; i <= 4; i++) {
      const value = min + ((max - min) * i) / 4;
      const gy = py(value);
      root.append(svg("line", { x1: padL, y1: gy, x2: W - padR, y2: gy, stroke: "#d7e2da", "stroke-width": 1 }));
      root.append(text(padL - 8, gy + 4, shortMoney(value), { "text-anchor": "end" }));
    }
    const linePath = valid.map((p, i) => (i === 0 ? "M" : "L") + px(i).toFixed(1) + " " + py(p.value).toFixed(1)).join(" ");
    const base = H - padB;
    const areaPath = linePath + ` L ${px(valid.length - 1).toFixed(1)} ${base} L ${px(0).toFixed(1)} ${base} Z`;
    root.append(svg("path", { d: areaPath, fill: color, "fill-opacity": 0.12 }));
    root.append(svg("path", { d: linePath, fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    valid.forEach((p, i) => {
      const dot = svg("circle", { cx: px(i), cy: py(p.value), r: 3.5, fill: "#fff", stroke: color, "stroke-width": 2 });
      dot.append(svg("title", {}, p.label + ": " + EUC.formatMoney(p.value)));
      root.append(dot);
    });
    const marks = valid.length <= 2 ? valid.map((_, i) => i) : [0, Math.floor((valid.length - 1) / 2), valid.length - 1];
    for (const i of marks) {
      root.append(text(px(i), H - 8, valid[i].label, { "text-anchor": i === 0 ? "start" : i === valid.length - 1 ? "end" : "middle" }));
    }
    return root;
  }

  function bars({ groups, series, height = 210, label = "Money in and out" }) {
    const list = (groups || []).filter(Boolean);
    if (!list.length || list.every((g) => (g.values || []).every((v) => !v))) return empty("No activity in the last 6 months yet.");
    const W = 640;
    const H = height;
    const padL = 58;
    const padR = 16;
    const padT = 20;
    const padB = 30;
    const max = Math.max(1, ...list.flatMap((g) => g.values.map((v) => Math.max(0, v))));
    const top = max * 1.1;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img", "aria-label": label });
    for (let i = 0; i <= 4; i++) {
      const value = (top * i) / 4;
      const gy = padT + plotH - (value / top) * plotH;
      root.append(svg("line", { x1: padL, y1: gy, x2: W - padR, y2: gy, stroke: "#d7e2da", "stroke-width": 1 }));
      root.append(text(padL - 8, gy + 4, shortMoney(value), { "text-anchor": "end" }));
    }
    const groupW = plotW / list.length;
    const inner = Math.min(46, groupW * 0.62);
    const barW = Math.max(6, inner / Math.max(1, series.length) - 3);
    list.forEach((group, gi) => {
      const center = padL + groupW * gi + groupW / 2;
      const start = center - (barW * series.length + 3 * (series.length - 1)) / 2;
      series.forEach((s, si) => {
        const value = Math.max(0, group.values[si] || 0);
        const bh = (value / top) * plotH;
        const x = start + si * (barW + 3);
        const rect = svg("rect", { x, y: padT + plotH - bh, width: barW, height: Math.max(bh, value > 0 ? 2 : 0), rx: 2, fill: s.color });
        rect.append(svg("title", {}, group.label + " / " + s.name + ": " + EUC.formatMoney(value)));
        root.append(rect);
      });
      root.append(text(center, H - 9, group.label, { "text-anchor": "middle" }));
    });
    const wrap = EUC.el("div", { class: "chart-wrap" }, legend(series.map((s) => ({ label: s.name, color: s.color }))), root);
    return wrap;
  }

  function donut({ slices, centerLabel = "Total", centerValue = "" }) {
    const list = (slices || []).filter((s) => s.value > 0);
    if (!list.length) return empty("No spending in this period yet.");
    const total = list.reduce((sum, s) => sum + s.value, 0);
    const size = 176;
    const radius = 62;
    const circ = 2 * Math.PI * radius;
    const root = svg("svg", { viewBox: `0 0 ${size} ${size}`, class: "chart-donut", role: "img", "aria-label": "Spending by type" });
    root.append(svg("circle", { cx: size / 2, cy: size / 2, r: radius, fill: "none", stroke: "#e4f0e8", "stroke-width": 26 }));
    let offset = 0;
    list.forEach((slice, index) => {
      const color = slice.color || PALETTE[index % PALETTE.length];
      const length = (slice.value / total) * circ;
      const arc = svg("circle", {
        cx: size / 2, cy: size / 2, r: radius, fill: "none", stroke: color, "stroke-width": 26,
        "stroke-dasharray": `${Math.max(length - 2, 0.5)} ${circ - Math.max(length - 2, 0.5)}`,
        "stroke-dashoffset": -offset, transform: `rotate(-90 ${size / 2} ${size / 2})`,
      });
      arc.append(svg("title", {}, slice.label + ": " + EUC.formatMoney(slice.value) + " (" + Math.round((slice.value / total) * 100) + "%)"));
      root.append(arc);
      offset += length;
    });
    root.append(text(size / 2, size / 2 - 2, centerValue || shortMoney(total), { "text-anchor": "middle", "font-size": 17, "font-weight": 700, fill: "#0a3f2a" }));
    root.append(text(size / 2, size / 2 + 15, centerLabel, { "text-anchor": "middle", "font-size": 10.5 }));
    const legendBox = EUC.el("div", { class: "chart-donut-legend" });
    list.forEach((slice, index) => {
      const color = slice.color || PALETTE[index % PALETTE.length];
      legendBox.append(EUC.el("div", { class: "chart-donut-row" },
        EUC.el("span", { class: "swatch", style: "background:" + color }),
        EUC.el("span", { class: "name", text: slice.label }),
        EUC.el("span", { class: "val", text: EUC.formatMoney(slice.value) }),
        EUC.el("span", { class: "pct", text: Math.round((slice.value / total) * 100) + "%" })));
    });
    return EUC.el("div", { class: "chart-donut-wrap" }, root, legendBox);
  }

  function topSlices(categories, limit = 5) {
    const out = categories.filter((c) => c.out_cents > 0).map((c) => ({ label: c.label, value: c.out_cents, kind: c.kind }));
    if (out.length <= limit) return out;
    const head = out.slice(0, limit);
    const rest = out.slice(limit).reduce((sum, c) => sum + c.value, 0);
    head.push({ label: "Other", value: rest, kind: "other" });
    return head;
  }

  const api = { line, bars, donut, topSlices, palette: PALETTE };
  EUC.charts = api;
  window.EUCCharts = api;
  return api;
})();
