// Crisp, zero-dependency interactive SVG charts for AptiPro

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

export function lineChart(data, { height = 210, color = '#2948c8', unit = '%', emptyText = 'No trend data yet' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';
  if (!data || !data.length) {
    wrap.innerHTML = `<div class="empty-state">${emptyText}</div>`;
    return wrap;
  }

  const w = 580;
  const pad = { top: 20, right: 20, bottom: 34, left: 40 };
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${height}`, class: 'chart-svg' });

  // Gradient fill
  const gradId = 'grad-' + Math.random().toString(36).slice(2, 8);
  const defs = svgEl('defs');
  const grad = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
  grad.append(
    svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.28' }),
    svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0.02' })
  );
  defs.appendChild(grad);
  svg.appendChild(defs);

  // Horizontal grid lines (0, 25, 50, 75, 100)
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = pad.top + innerH - (pct / 100) * innerH;
    svg.appendChild(svgEl('line', { x1: pad.left, y1: y, x2: w - pad.right, y2: y, stroke: 'currentColor', 'stroke-opacity': '0.1', 'stroke-dasharray': pct === 0 ? '0' : '3,3' }));
    const txt = svgEl('text', { x: pad.left - 8, y: y + 4, 'text-anchor': 'end', 'font-size': '10.5', fill: 'currentColor', opacity: '0.55' });
    txt.textContent = pct;
    svg.appendChild(txt);
  }

  const pts = data.map((d, i) => {
    const x = pad.left + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
    const val = Math.max(0, Math.min(100, Number(d.value) || 0));
    const y = pad.top + innerH - (val / 100) * innerH;
    return { x, y, val, label: d.label };
  });

  // Area polygon
  const areaD = `M ${pts[0].x} ${pad.top + innerH} ` + pts.map(p => `L ${p.x} ${p.y}`).join(' ') + ` L ${pts[pts.length - 1].x} ${pad.top + innerH} Z`;
  svg.appendChild(svgEl('path', { d: areaD, fill: `url(#${gradId})` }));

  // Line path
  const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  svg.appendChild(svgEl('path', { d: lineD, fill: 'none', stroke: color, 'stroke-width': '2.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

  // Points + labels
  pts.forEach((p) => {
    const g = svgEl('g');
    const title = svgEl('title');
    title.textContent = `${p.label}: ${p.val}${unit}`;
    g.appendChild(title);
    g.appendChild(svgEl('circle', { cx: p.x, cy: p.y, r: '4.8', fill: '#fff', stroke: color, 'stroke-width': '2.5' }));
    const lbl = svgEl('text', { x: p.x, y: height - 10, 'text-anchor': 'middle', 'font-size': '10', fill: 'currentColor', opacity: '0.65' });
    lbl.textContent = String(p.label).length > 10 ? String(p.label).slice(0, 9) + '…' : p.label;
    svg.appendChild(lbl);
    svg.appendChild(g);
  });

  wrap.appendChild(svg);
  return wrap;
}

export function barChart(data, { height = 210, palette = ['#2948c8', '#6d35b5', '#0b7f79', '#d97706'], unit = '%', maxVal = 100, emptyText = 'No chart data yet' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';
  if (!data || !data.length) {
    wrap.innerHTML = `<div class="empty-state">${emptyText}</div>`;
    return wrap;
  }

  const w = 560;
  const pad = { top: 24, right: 16, bottom: 42, left: 38 };
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = maxVal || Math.max(...data.map(d => Number(d.value) || 0), 10);

  const svg = svgEl('svg', { viewBox: `0 0 ${w} ${height}`, class: 'chart-svg' });
  svg.appendChild(svgEl('line', { x1: pad.left, y1: pad.top + innerH, x2: w - pad.right, y2: pad.top + innerH, stroke: 'currentColor', 'stroke-opacity': '0.18' }));

  const slot = innerW / data.length;
  const barW = Math.min(54, slot * 0.58);

  data.forEach((d, i) => {
    const val = Math.max(0, Number(d.value) || 0);
    const barH = Math.max(2, (val / max) * innerH);
    const x = pad.left + i * slot + (slot - barW) / 2;
    const y = pad.top + innerH - barH;
    const fill = d.color || palette[i % palette.length];

    const g = svgEl('g');
    const title = svgEl('title');
    title.textContent = `${d.label}: ${val}${unit}`;
    g.appendChild(title);
    g.appendChild(svgEl('rect', { x, y, width: barW, height: barH, rx: '6', fill }));

    const vTxt = svgEl('text', { x: x + barW / 2, y: y - 6, 'text-anchor': 'middle', 'font-size': '10.5', 'font-weight': '700', fill: 'currentColor' });
    vTxt.textContent = `${val}${unit}`;
    g.appendChild(vTxt);

    const xTxt = svgEl('text', { x: x + barW / 2, y: height - 14, 'text-anchor': 'middle', 'font-size': '10', fill: 'currentColor', opacity: '0.7' });
    xTxt.textContent = String(d.label).length > 13 ? String(d.label).slice(0, 12) + '…' : d.label;
    g.appendChild(xTxt);

    svg.appendChild(g);
  });

  wrap.appendChild(svg);
  return wrap;
}

export function donutChart(segments, { size = 160, centerValue = '', centerLabel = '' } = {}) {
  const wrap = document.createElement('div');
  wrap.style.display = 'flex';
  wrap.style.alignItems = 'center';
  wrap.style.gap = '20px';
  wrap.style.flexWrap = 'wrap';
  wrap.style.justifyContent = 'center';

  const total = segments.reduce((s, x) => s + (Number(x.value) || 0), 0) || 1;
  const r = 56;
  const c = 2 * Math.PI * r;
  const svg = svgEl('svg', { viewBox: '0 0 150 150', width: size, height: size });

  let offset = 0;
  segments.forEach((seg) => {
    const val = Number(seg.value) || 0;
    const len = (val / total) * c;
    svg.appendChild(svgEl('circle', {
      cx: '75', cy: '75', r,
      fill: 'none',
      stroke: seg.color,
      'stroke-width': '18',
      'stroke-dasharray': `${len} ${c - len}`,
      'stroke-dashoffset': String(-offset),
      transform: 'rotate(-90 75 75)',
    }));
    offset += len;
  });

  const t1 = svgEl('text', { x: '75', y: '73', 'text-anchor': 'middle', 'font-size': '22', 'font-weight': '800', fill: 'currentColor' });
  t1.textContent = centerValue;
  const t2 = svgEl('text', { x: '75', y: '91', 'text-anchor': 'middle', 'font-size': '10', fill: 'currentColor', opacity: '0.65' });
  t2.textContent = centerLabel;
  svg.append(t1, t2);

  const legend = document.createElement('div');
  legend.style.display = 'flex';
  legend.style.flexDirection = 'column';
  legend.style.gap = '8px';
  segments.forEach((seg) => {
    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.gap = '8px';
    row.style.fontSize = '13px';
    row.innerHTML = `<span style="width:11px;height:11px;border-radius:3px;background:${seg.color};display:inline-block"></span><span>${seg.label}: <strong>${seg.value}</strong></span>`;
    legend.appendChild(row);
  });

  wrap.append(svg, legend);
  return wrap;
}
