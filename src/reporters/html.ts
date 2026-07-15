import { writeFile } from 'node:fs/promises';
import type { RunReport } from '../core/types.js';

function escape(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
  })[character] ?? character);
}

function reportData(report: RunReport): string {
  return JSON.stringify({
    findings: report.findings.map((item) => ({
      ...item,
      evidence: item.evidence?.slice(0, 8_000),
    })),
  }).replaceAll('<', '\\u003c');
}

export async function writeHtmlReport(report: RunReport, destination: string): Promise<void> {
  const severityCards = Object.entries(report.summary.severities)
    .filter(([, count]) => count > 0)
    .map(([severity, count]) => `<button class="metric" data-filter-severity="${severity}"><span>${count}</span><small>${severity}</small></button>`)
    .join('');
  const checks = report.checks.map((check) => `
    <article class="check ${check.status}">
      <div><strong>${escape(check.name)}</strong><p>${escape(check.summary ?? '')}</p></div>
      <span>${check.status}</span>
    </article>`).join('');
  const findings = report.findings.map((item) => `
    <article class="finding" data-severity="${item.severity}" data-category="${item.category}" data-search="${escape(`${item.title} ${item.description} ${item.location?.path ?? ''}`.toLowerCase())}">
      <div class="finding-head"><span class="pill ${item.severity}">${item.severity}</span><span class="category">${item.category}</span><span class="confidence">${item.confidence} confidence</span></div>
      <h3>${escape(item.title)}</h3>
      <p>${escape(item.description)}</p>
      ${item.location ? `<code>${escape(item.location.path)}${item.location.line ? `:${item.location.line}` : ''}</code>` : ''}
      ${item.evidence ? `<details><summary>Evidence</summary><pre>${escape(item.evidence)}</pre></details>` : ''}
      ${item.remediation ? `<div class="remediation"><strong>Repair</strong><p>${escape(item.remediation)}</p></div>` : ''}
      ${item.standards?.length ? `<footer>${item.standards.map((standard) => `<span>${escape(standard)}</span>`).join('')}</footer>` : ''}
    </article>`).join('');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Argus QA · ${report.summary.passed ? 'Pass' : 'Fail'} · ${report.summary.score}/100</title>
<style>
:root{color-scheme:dark;--bg:#090d16;--panel:#111827;--line:#243044;--text:#e8edf7;--muted:#98a6bd;--accent:#7dd3fc;--good:#34d399;--bad:#fb7185;--warn:#fbbf24}*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% -10%,#18294a 0,transparent 34%),var(--bg);font:15px/1.55 Inter,ui-sans-serif,system-ui;color:var(--text)}main{max-width:1180px;margin:auto;padding:46px 24px 100px}.eyebrow{letter-spacing:.18em;text-transform:uppercase;color:var(--accent);font-size:12px;font-weight:800}h1{font-size:clamp(38px,7vw,78px);line-height:.95;margin:14px 0}.subtitle{color:var(--muted);font-size:18px;max-width:720px}.hero{display:grid;grid-template-columns:1fr auto;gap:30px;align-items:end;padding-bottom:32px;border-bottom:1px solid var(--line)}.score{width:168px;height:168px;border-radius:50%;display:grid;place-content:center;text-align:center;border:12px solid ${report.summary.passed ? 'var(--good)' : 'var(--bad)'};box-shadow:0 0 44px #0008}.score strong{font-size:48px;line-height:1}.score small{color:var(--muted)}.verdict{color:${report.summary.passed ? 'var(--good)' : 'var(--bad)'};font-weight:900}.metrics{display:flex;gap:12px;flex-wrap:wrap;margin:28px 0}.metric{min-width:92px;border:1px solid var(--line);background:var(--panel);color:var(--text);border-radius:14px;padding:14px;cursor:pointer;text-align:left}.metric:hover,.metric.active{border-color:var(--accent)}.metric span{display:block;font-size:26px;font-weight:800}.metric small{text-transform:uppercase;color:var(--muted)}h2{font-size:24px;margin:42px 0 18px}.checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:10px}.check{display:flex;justify-content:space-between;gap:15px;background:#0e1523;border:1px solid var(--line);padding:14px 16px;border-radius:12px}.check p{color:var(--muted);margin:4px 0 0;font-size:13px}.check>span{text-transform:uppercase;font-size:11px;font-weight:900}.check.passed>span{color:var(--good)}.check.failed>span,.check.error>span{color:var(--bad)}.check.skipped>span{color:var(--muted)}.toolbar{display:flex;gap:10px;position:sticky;top:0;background:#090d16e8;backdrop-filter:blur(12px);padding:12px 0;z-index:5}.toolbar input,.toolbar select{border:1px solid var(--line);background:var(--panel);color:var(--text);border-radius:10px;padding:11px 13px}.toolbar input{flex:1}.finding{background:linear-gradient(145deg,#111827,#0d1421);border:1px solid var(--line);border-radius:16px;padding:20px;margin:12px 0;box-shadow:0 15px 40px #0002}.finding.hidden{display:none}.finding-head{display:flex;gap:8px;align-items:center}.pill,.category,.confidence{font-size:11px;text-transform:uppercase;font-weight:900;border-radius:99px;padding:4px 8px}.pill{color:#070b12}.pill.blocker,.pill.critical,.pill.high{background:var(--bad)}.pill.medium{background:var(--warn)}.pill.low{background:var(--accent)}.pill.info{background:var(--muted)}.category,.confidence{border:1px solid var(--line);color:var(--muted)}.finding h3{margin:14px 0 5px;font-size:20px}.finding>p,.remediation p{color:#bdc7d8}.finding code{display:inline-block;background:#070b12;padding:6px 9px;border-radius:7px;color:var(--accent)}details{margin-top:14px}pre{white-space:pre-wrap;overflow:auto;background:#070b12;padding:14px;border-radius:10px;color:#c9d3e4}.remediation{border-left:3px solid var(--good);padding-left:14px;margin-top:18px}.remediation p{margin:4px 0}.finding footer{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.finding footer span{color:var(--muted);font-size:11px;border-bottom:1px dotted var(--muted)}@media(max-width:650px){.hero{grid-template-columns:1fr}.score{width:128px;height:128px}.score strong{font-size:38px}}
</style></head><body><main>
<section class="hero"><div><div class="eyebrow">Argus QA · nothing escapes</div><h1>Release verdict</h1><p class="subtitle">Full-spectrum evidence across code, tests, security, supply chain, APIs, UI, UX, accessibility, performance and AI safety.</p><p class="verdict">${report.summary.passed ? 'READY TO SHIP' : 'QUALITY GATE BLOCKED'}</p></div><div class="score"><strong>${report.summary.score}</strong><small>out of 100</small></div></section>
<div class="metrics">${severityCards}<button class="metric" id="reset"><span>${report.findings.length}</span><small>all findings</small></button></div>
<h2>Verification matrix</h2><section class="checks">${checks}</section>
<h2>Evidence-backed findings</h2><div class="toolbar"><input id="search" type="search" placeholder="Search findings, files, evidence…"><select id="category"><option value="">All categories</option>${[...new Set(report.findings.map((item) => item.category))].map((category) => `<option>${category}</option>`).join('')}</select></div>
<section id="findings">${findings || '<p class="subtitle">No findings. The configured quality gate passed.</p>'}</section>
<script type="application/json" id="report-data">${reportData(report)}</script><script>
const cards=[...document.querySelectorAll('.finding')],search=document.querySelector('#search'),category=document.querySelector('#category');let severity='';function apply(){const q=search.value.trim().toLowerCase(),c=category.value;for(const card of cards)card.classList.toggle('hidden',!!((severity&&card.dataset.severity!==severity)||(c&&card.dataset.category!==c)||(q&&!card.dataset.search.includes(q))))}search.addEventListener('input',apply);category.addEventListener('change',apply);document.querySelectorAll('[data-filter-severity]').forEach(button=>button.addEventListener('click',()=>{severity=severity===button.dataset.filterSeverity?'':button.dataset.filterSeverity;document.querySelectorAll('.metric').forEach(item=>item.classList.toggle('active',item===button&&!!severity));apply()}));document.querySelector('#reset').addEventListener('click',()=>{severity='';search.value='';category.value='';document.querySelectorAll('.metric').forEach(item=>item.classList.remove('active'));apply()});
</script></main></body></html>`;
  await writeFile(destination, html);
}
