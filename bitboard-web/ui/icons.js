// The page's icons: small line drawings on a 24-unit grid, drawn in the current text colour. Built as SVG elements in
// code, so the page needs no icon font, no image requests and no inline markup.

const NS = "http://www.w3.org/2000/svg";

/** Each icon: its line path, and any solid dots as [x, y, radius]. */
const ICONS = {
  back: { d: "M15 5l-7 7 7 7" },
  add: { d: "M12 5v14M5 12h14" },
  undo: { d: "M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" },
  redo: { d: "M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" },
  more: { dots: [[12, 5, 1.8], [12, 12, 1.8], [12, 19, 1.8]] },
  // A die's five face, square on: reads as dice at any size.
  dice: { d: "M7 3h10a4 4 0 014 4v10a4 4 0 01-4 4H7a4 4 0 01-4-4V7a4 4 0 014-4z", dots: [[8, 8, 1.7], [16, 8, 1.7], [12, 12, 1.7], [8, 16, 1.7], [16, 16, 1.7]] },
  // An hourglass: whose turn it is.
  turns: { d: "M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9" },
  rotate: { d: "M20 12a8 8 0 11-2.3-5.6M20 4v5h-5" },
  edit: { d: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4" },
  delete: { d: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" },
  done: { d: "M5 12.5l4.5 4.5L19 7.5" },
  close: { d: "M6 6l12 12M18 6L6 18" },
  swap: { d: "M7 7h13l-4-4M17 17H4l4 4" },
  photo: { d: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4", dots: [[15.5, 9, 1.5]] },
  person: { d: "M12 12a4 4 0 100-8 4 4 0 000 8zM5 21a7 7 0 0114 0" },
  open: { d: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2zM12 10v6M9 13l3-3 3 3" },
  save: { d: "M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14" },
  select: { d: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4", dots: [[9, 12, 1.6], [15, 12, 1.6]] },
  zoomin: { d: "M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20 20M10.5 8v5M8 10.5h5" },
  zoomout: { d: "M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20 20M8 10.5h5" },
  wifi: { d: "M2.5 9a14 14 0 0119 0M5.5 12.5a9.5 9.5 0 0113 0M8.5 16a5 5 0 017 0", dots: [[12, 19.5, 1.6]] },
};

/** An SVG icon [name], hidden from screen readers: the button carrying it is named. */
export function icon(name) {
  const { d, dots = [] } = ICONS[name];
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "bb-icon");
  if (d) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  for (const [x, y, r] of dots) {
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("cx", x);
    dot.setAttribute("cy", y);
    dot.setAttribute("r", r);
    dot.setAttribute("class", "bb-icon-dot");
    svg.append(dot);
  }
  return svg;
}

/** Puts its icon in every element marked data-icon, before any text it has. */
export function fillIcons(root = document) {
  for (const el of root.querySelectorAll("[data-icon]")) if (!el.querySelector(".bb-icon")) el.prepend(icon(el.dataset.icon));
}
