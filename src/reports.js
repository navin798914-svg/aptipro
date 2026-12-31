'use strict';

const PDFDocument = require('pdfkit');
const XLSX = require('xlsx');

function generateStudentResultPdf(res, payload) {
  const { result, test, student, college, answers, rank } = payload;
  const doc = new PDFDocument({ margin: 45, size: 'A4' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="AptiPro-Report-${student.register_no || student.id}-${test.id}.pdf"`
  );
  doc.pipe(res);

  // Header Banner
  doc.rect(0, 0, doc.page.width, 96).fill('#2948c8');
  doc.fillColor('#ffffff').fontSize(22).font('Helvetica-Bold').text('AptiPro', 45, 26);
  doc.fontSize(10).font('Helvetica').text('Campus Aptitude Platform • Official Performance Report', 45, 52);
  doc.fontSize(9).text(`Generated: ${new Date().toLocaleString()}`, 45, 68);
  doc.fontSize(18).font('Helvetica-Bold').text(`${Number(result.percentage).toFixed(1)}%`, doc.page.width - 130, 32, { width: 85, align: 'right' });
  doc.fontSize(9).font('Helvetica').text('OVERALL SCORE', doc.page.width - 130, 56, { width: 85, align: 'right' });

  doc.moveDown(3);
  doc.fillColor('#182044').fontSize(15).font('Helvetica-Bold').text(test.title, 45, 114);
  doc.fontSize(10).font('Helvetica').fillColor('#525c7a')
    .text(`${college?.name || 'Global'}  |  ${student.name} (${student.register_no || 'N/A'})  |  ${student.department_name || 'General'}`, 45, 134);

  // Summary Metrics Grid
  const topY = 160;
  const metrics = [
    ['Marks Obtained', `${result.score} / ${result.total_marks}`],
    ['Accuracy', `${Number(result.accuracy).toFixed(1)}%`],
    ['Rank', rank ? `#${rank}` : '—'],
    ['Time Taken', formatSeconds(result.time_seconds)],
    ['Correct', `${result.correct_count}`],
    ['Incorrect', `${result.wrong_count}`],
    ['Skipped', `${result.skipped_count}`],
    ['Total Qs', `${result.total_questions}`],
  ];

  const boxW = (doc.page.width - 90 - 24) / 4;
  metrics.forEach(([label, val], idx) => {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const x = 45 + col * (boxW + 8);
    const y = topY + row * 56;
    doc.roundedRect(x, y, boxW, 48, 6).fillAndStroke('#f4f6fc', '#dce2f2');
    doc.fillColor('#647091').fontSize(8).font('Helvetica').text(label.toUpperCase(), x + 10, y + 10);
    doc.fillColor('#182044').fontSize(13).font('Helvetica-Bold').text(val, x + 10, y + 24);
  });

  // Question-wise Analysis
  let y = topY + 128;
  doc.fillColor('#182044').fontSize(12).font('Helvetica-Bold').text('Question-wise Analysis', 45, y);
  y += 20;

  answers.forEach((a, idx) => {
    if (y > doc.page.height - 110) {
      doc.addPage();
      y = 48;
    }
    const statusColor = a.selected === null ? '#64748b' : a.is_correct ? '#0b7f79' : '#c23636';
    const statusText = a.selected === null ? 'SKIPPED' : a.is_correct ? 'CORRECT' : 'INCORRECT';

    doc.roundedRect(45, y, doc.page.width - 90, 56, 5).fillAndStroke('#ffffff', '#e4e8f4');
    doc.fillColor('#2948c8').fontSize(9).font('Helvetica-Bold').text(`Q${idx + 1}.`, 54, y + 8);
    doc.fillColor('#182044').fontSize(9).font('Helvetica').text(a.body.slice(0, 120) + (a.body.length > 120 ? '...' : ''), 74, y + 8, { width: 350 });
    doc.fillColor(statusColor).fontSize(8).font('Helvetica-Bold').text(statusText, doc.page.width - 125, y + 8, { width: 70, align: 'right' });

    const opts = a.options || [];
    const yourAns = a.selected !== null && a.selected !== undefined ? opts[a.selected] : 'Unanswered';
    const rightAns = opts[a.correct] ?? '';
    doc.fillColor('#475569').fontSize(8).font('Helvetica')
      .text(`Your Answer: ${yourAns}   |   Correct: ${rightAns}   |   Time: ${a.seconds || 0}s`, 54, y + 36, { width: doc.page.width - 110 });
    y += 64;
  });

  doc.end();
}

function generateAnalyticsPdf(res, payload) {
  const { title, subtitle, summary, rows, headers, filename = 'AptiPro-Analytics-Report.pdf' } = payload;
  const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  doc.rect(0, 0, doc.page.width, 76).fill('#6d35b5');
  doc.fillColor('#ffffff').fontSize(20).font('Helvetica-Bold').text(title, 40, 20);
  doc.fontSize(10).font('Helvetica').text(subtitle, 40, 46);

  let y = 96;
  if (summary && summary.length) {
    const w = (doc.page.width - 80 - (summary.length - 1) * 10) / summary.length;
    summary.forEach(([k, v], i) => {
      const x = 40 + i * (w + 10);
      doc.roundedRect(x, y, w, 52, 6).fillAndStroke('#f4f5fc', '#dce2f2');
      doc.fillColor('#647091').fontSize(8).font('Helvetica').text(k.toUpperCase(), x + 10, y + 10);
      doc.fillColor('#182044').fontSize(15).font('Helvetica-Bold').text(String(v), x + 10, y + 26);
    });
    y += 72;
  }

  // Table header
  const colW = (doc.page.width - 80) / headers.length;
  doc.rect(40, y, doc.page.width - 80, 24).fill('#2948c8');
  headers.forEach((h, i) => {
    doc.fillColor('#ffffff').fontSize(8).font('Helvetica-Bold').text(h, 46 + i * colW, y + 8, { width: colW - 8 });
  });
  y += 24;

  rows.forEach((row, rIdx) => {
    if (y > doc.page.height - 50) {
      doc.addPage();
      y = 40;
    }
    doc.rect(40, y, doc.page.width - 80, 20).fill(rIdx % 2 === 0 ? '#ffffff' : '#f7f8fd');
    row.forEach((cell, i) => {
      doc.fillColor('#182044').fontSize(8).font('Helvetica').text(String(cell ?? '—').slice(0, 32), 46 + i * colW, y + 6, { width: colW - 8 });
    });
    y += 20;
  });

  doc.end();
}

function sendWorkbook(res, filename, sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, data] of sheets) {
    const ws = XLSX.utils.json_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  }
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
}

function parseQuestionsBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  return XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
}

function formatSeconds(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

module.exports = {
  generateStudentResultPdf,
  generateAnalyticsPdf,
  sendWorkbook,
  parseQuestionsBuffer,
};
