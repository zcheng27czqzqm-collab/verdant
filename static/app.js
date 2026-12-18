"use strict";

/* ================================================================ 工具 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const WEEK = "日一二三四五六";
const parseISO = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
const byZh = (a, b) => a.localeCompare(b, "zh");
const newest = (a, b) => (b.date || "").localeCompare(a.date || "") || (b.created || "").localeCompare(a.created || "");
const oldest = (a, b) => newest(b, a);

function fmtDate(iso, withWeek = true) {
  if (!iso) return "";
  const d = parseISO(iso);
  const y = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}年`;
  return `${y}${d.getMonth() + 1}月${d.getDate()}日${withWeek ? ` 周${WEEK[d.getDay()]}` : ""}`;
}
function fmtMin(m) {
  m = Math.round(Number(m) || 0);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} 小时 ${r} 分` : `${h} 小时`;
}
const daysSince = (iso) => Math.round((parseISO(today()) - parseISO(iso)) / 86400000);
const excerpt = (t, n = 18) => {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n) + "…" : s;
};

/* ================================================================ 状态与接口 */
let S = { books: [], ideas: [], workouts: [], skills: [], dataPath: "" };
const UI = { view: "today", bookQuery: "", pendingLinks: [], open: new Set() };
const find = (col, id) => S[col].find((x) => x.id === id);

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast show${isErr ? " err" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = "toast"), isErr ? 4000 : 2200);
}

async function refresh() {
  S = await api("GET", "/api/data");
  renderAll();
}

async function act(fn, okMsg) {
  try {
    await fn();
    await refresh();
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast(e.message || "操作失败，请检查本地服务是否在运行", true);
  }
}

function fold(key, summary, inner) {
  return `<details data-key="${esc(key)}" ${UI.open.has(key) ? "open" : ""}><summary>${summary}</summary>${inner}</details>`;
}

function renderAll() {
  renderToday();
  renderReading();
  renderIdeaForm();
  renderIdeas();
  renderWorkouts();
  renderSkills();
  $("#dataPath").textContent = S.dataPath ? `数据保存在 ${S.dataPath}` : "";
}

/* ================================================================ 阅读 */
const BOOK_COLS = [["backlog", "打算读"], ["reading", "正在读"], ["done", "已读完"]];
const BOOK_EMPTY = {
  backlog: "想读的书放在这里。",
  reading: "从「打算读」里挑一本开始吧。",
  done: "读完的书会在这里沉淀下来。",
};
const bookMin = (b) => sum(b.sessions || [], (s) => s.minutes);
const minOn = (b, d) => sum((b.sessions || []).filter((s) => s.date === d), (s) => s.minutes);
const readingOn = (d) => sum(S.books, (b) => minOn(b, d));

function bookMatches(b, q) {
  q = q.trim().toLowerCase();
  if (!q) return true;
  const tags = (b.tags || []).map((t) => t.toLowerCase());
  if (q.startsWith("#")) return tags.includes(q.slice(1));
  return b.title.toLowerCase().includes(q) || (b.author || "").toLowerCase().includes(q) || tags.some((t) => t.includes(q));
}

function tagButton(t, extra = "") {
  return `<button class="tag ${UI.bookQuery === "#" + t ? "on" : ""}" data-act="tag-filter" data-tag="${esc(t)}">#${esc(t)}${extra}</button>`;
}

function sessionList(b) {
  const list = [...(b.sessions || [])].sort(newest);
  if (!list.length) return "";
  const days = new Set(list.map((s) => s.date)).size;
  const rows = list.map((s) => `
    <li><span>${fmtDate(s.date)}</span>
      <span>${fmtMin(s.minutes)}<button class="icon-btn" aria-label="删除这条阅读记录"
        data-act="sub-del" data-col="books" data-id="${esc(b.id)}" data-sub="sessions" data-sid="${esc(s.id)}">×</button></span></li>`).join("");
  return fold(`s-${b.id}`, `阅读记录，共 ${days} 天`, `<ul class="rows">${rows}</ul>`);
}

function bookCard(b) {
  const id = esc(b.id);
  const move = (to, label, cls = "") => `<button class="btn small ${cls}" data-act="book-move" data-id="${id}" data-to="${to}">${label}</button>`;
  const total = bookMin(b);
  let body = "", moves = "";

  if (b.status === "backlog") {
    moves = move("reading", "开始读");
  } else if (b.status === "reading") {
    body = `
      <div class="meter"><span class="big">${fmtMin(total)}</span>
        <span class="muted small">累计，今天 ${fmtMin(minOn(b, today()))}</span></div>
      <form class="mini-form" data-form="session" data-id="${id}">
        <input type="number" name="minutes" min="1" max="1440" placeholder="分钟" required aria-label="本次时长（分钟）">
        <input type="date" name="date" value="${today()}" aria-label="日期">
        <button class="btn small primary">记一次</button>
      </form>
      ${sessionList(b)}`;
    moves = move("done", "读完了") + move("backlog", "放回打算读", "quiet");
  } else {
    body = `<p class="muted small" style="margin:0">${b.finished ? fmtDate(b.finished, false) + "读完，" : ""}共读 ${fmtMin(total)}</p>${sessionList(b)}`;
    moves = move("reading", "再读一遍", "quiet");
  }

  return `
    <article class="card">
      <div class="card-top">
        <h3>${esc(b.title)}</h3>
        <button class="icon-btn" data-act="del" data-col="books" data-id="${id}" aria-label="删除《${esc(b.title)}》">×</button>
      </div>
      ${b.author ? `<p class="by">${esc(b.author)}</p>` : ""}
      ${b.tags?.length ? `<div class="tags">${b.tags.map((t) => tagButton(t)).join("")}</div>` : ""}
      ${body}
      <div class="card-actions">${moves}</div>
    </article>`;
}

function renderReading() {
  const counts = {};
  S.books.forEach((b) => (b.tags || []).forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
  $("#tagCloud").innerHTML = Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || byZh(a[0], b[0]))
    .map(([t, n]) => tagButton(t, ` <small>${n}</small>`)).join("");

  const order = {
    backlog: (a, b) => (b.created || "").localeCompare(a.created || ""),
    reading: (a, b) => (b.started || "").localeCompare(a.started || ""),
    done: (a, b) => (b.finished || "").localeCompare(a.finished || ""),
  };
  $("#bookBoard").innerHTML = BOOK_COLS.map(([st, label]) => {
    const list = S.books.filter((b) => b.status === st && bookMatches(b, UI.bookQuery)).sort(order[st]);
    const empty = UI.bookQuery ? "没有匹配的书。" : BOOK_EMPTY[st];
    return `<section class="col ${st === "reading" ? "active" : ""}">
      <h2>${label}<span class="count">${list.length}</span></h2>
      ${list.map(bookCard).join("") || `<p class="empty">${empty}</p>`}
    </section>`;
  }).join("");
}

/* ================================================================ 观点 */
function resolveLink(ref) {
  const i = ref.indexOf(":");
  const type = ref.slice(0, i), v = ref.slice(i + 1);
  if (type === "idea") {
    const x = find("ideas", v);
    return x ? { label: `「${excerpt(x.text, 16)}」`, attrs: `data-act="goto-idea" data-id="${esc(v)}"` } : { label: "已删除的观点" };
  }
  if (type === "book") {
    const b = find("books", v);
    return b ? { label: `《${b.title}》`, attrs: `data-act="goto-book" data-id="${esc(v)}"` } : { label: "已删除的书" };
  }
  if (type === "tag") return { label: `#${v}`, attrs: `data-act="goto-tag" data-tag="${esc(v)}"` };
  return { label: ref };
}

function linkChip(ref) {
  const r = resolveLink(ref);
  return r.attrs ? `<button class="chip" ${r.attrs}>${esc(r.label)}</button>` : `<span class="chip gone">${esc(r.label)}</span>`;
}

function ideaForm() { return $('form[data-form="idea-new"]'); }

function renderIdeaForm() {
  const f = ideaForm();
  const rel = f.elements.relation.value;
  const parentSel = f.elements.parent;
  const current = parentSel.value;
  const ideas = [...S.ideas].sort(newest);

  parentSel.innerHTML = `<option value="">选择原观点</option>` +
    ideas.map((i) => `<option value="${esc(i.id)}">${fmtDate(i.date, false)}｜${esc(excerpt(i.text, 24))}</option>`).join("");
  parentSel.value = current && find("ideas", current) ? current : "";
  parentSel.hidden = rel !== "extends";
  parentSel.required = rel === "extends";

  const tags = [...new Set(S.books.flatMap((b) => b.tags || []))].sort(byZh);
  const group = (label, opts) => (opts ? `<optgroup label="${label}">${opts}</optgroup>` : "");
  $("#linkSelect").innerHTML = `<option value="">选择要连接的对象</option>` +
    group("观点", ideas.map((i) => `<option value="idea:${esc(i.id)}">${esc(excerpt(i.text, 24))}</option>`).join("")) +
    group("书籍", [...S.books].sort((a, b) => byZh(a.title, b.title)).map((b) => `<option value="book:${esc(b.id)}">《${esc(b.title)}》</option>`).join("")) +
    group("概念标签", tags.map((t) => `<option value="tag:${esc(t)}">#${esc(t)}</option>`).join(""));
  $(".link-picker").hidden = rel !== "connects";

  $("#pendingLinks").innerHTML = rel !== "connects" ? "" : UI.pendingLinks.map((ref) =>
    `<span class="chip">${esc(resolveLink(ref).label)}<button type="button" class="chip-x" data-act="link-remove" data-ref="${esc(ref)}" aria-label="移除">×</button></span>`
  ).join("");
}

function ideaNode(i, kids, map, seen) {
  if (seen.has(i.id)) return "";
  seen.add(i.id);
  const id = esc(i.id);
  let rel = "独立观点", extra = "";
  if (i.relation === "extends") {
    const p = map[i.parent];
    rel = p ? `延伸自「${esc(excerpt(p.text, 12))}」` : "延伸自一条已删除的观点";
  } else if (i.relation === "connects") {
    rel = "连接至";
    extra = `<div class="links">${(i.links || []).map(linkChip).join("")}</div>`;
  }
  const children = (kids[i.id] || []).sort(oldest).map((k) => ideaNode(k, kids, map, seen)).join("");
  return `
    <div class="node">
      <article class="idea rel-${esc(i.relation)}" id="idea-${id}">
        <header><time datetime="${esc(i.date)}">${fmtDate(i.date)}</time><span class="rel"><span class="dot"></span>${rel}</span></header>
        <p class="idea-text">${esc(i.text)}</p>
        ${extra}
        <footer>
          <button class="link-btn" data-act="idea-extend" data-id="${id}">延伸这条</button>
          <button class="link-btn danger" data-act="del" data-col="ideas" data-id="${id}">删除</button>
        </footer>
      </article>
      ${children ? `<div class="branch">${children}</div>` : ""}
    </div>`;
}

function renderIdeas() {
  const map = Object.fromEntries(S.ideas.map((i) => [i.id, i]));
  const kids = {}, roots = [];
  for (const i of S.ideas) {
    if (i.relation === "extends" && map[i.parent] && i.parent !== i.id) (kids[i.parent] ||= []).push(i);
    else roots.push(i);
  }
  roots.sort(newest);
  if (!roots.length) {
    $("#ideaTree").innerHTML = `<p class="empty" style="margin-top:22px">还没有观点。在上面写下第一条，它会成为这棵树的根。</p>`;
    return;
  }
  const seen = new Set();
  let html = "", month = "";
  for (const r of roots) {
    const m = (r.date || "").slice(0, 7);
    if (m !== month) {
      const [y, mm] = m.split("-");
      html += `<h2 class="month">${y}年${Number(mm)}月</h2>`;
      month = m;
    }
    html += ideaNode(r, kids, map, seen);
  }
  $("#ideaTree").innerHTML = html;
}

/* ================================================================ 运动 */
const workoutSort = (a, b) =>
  (b.date + (b.start || "")).localeCompare(a.date + (a.start || "")) || (b.created || "").localeCompare(a.created || "");

function workoutTrend(desc) {
  if (!desc.length) return "";
  const month = desc.filter((w) => daysSince(w.date) < 30);
  const head = (legend) => `<div class="trend-head">
      <span>近 30 天练了 ${month.length} 次，共 ${fmtMin(sum(month, (w) => w.duration))}</span>
      ${legend ? `<span class="legend">${legend}</span>` : ""}
    </div>`;
  const pts = desc.slice(0, 20).reverse();
  const line = (key) => {
    const nums = pts.map((w) => w[key]).filter((v) => v != null);
    if (nums.length < 2) return "";
    const lo = Math.min(...nums), span = Math.max(...nums) - lo || 1, step = 600 / Math.max(pts.length - 1, 1);
    return pts.map((w, i) => w[key] == null ? null : `${(i * step).toFixed(1)},${(112 - ((w[key] - lo) / span) * 104).toFixed(1)}`)
      .filter(Boolean).join(" ");
  };
  const effort = line("effort"), hr = line("hr");
  if (!effort && !hr) return head("");
  const legend = (effort ? `<span class="lg-effort">主观强度</span>` : "") + (hr ? `<span class="lg-hr">平均心率</span>` : "");
  const drawn = [effort && "强度", hr && "心率"].filter(Boolean);
  return head(legend) + `
    <svg viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="最近 ${pts.length} 次运动的${drawn.join("与")}走势">
      ${hr ? `<polyline class="pl-hr" points="${hr}"/>` : ""}${effort ? `<polyline class="pl-effort" points="${effort}"/>` : ""}
    </svg>
    <p class="muted small" style="margin:0">最近 ${pts.length} 次运动，从左到右按时间排列；${drawn.length > 1 ? "两条线各按自身范围缩放，只看走势。" : "按自身范围缩放，只看走势。"}</p>`;
}

function renderWorkouts() {
  const workouts = [...S.workouts].sort(workoutSort);
  const dash = `<span class="muted">—</span>`;
  const val = (v, u) => (v == null ? dash : `${v}<span class="unit">${u}</span>`);

  const sports = [...new Set(S.workouts.map((w) => w.sport).filter(Boolean))].sort(byZh);
  $("#sportList").innerHTML = sports.map((s) => `<option value="${esc(s)}"></option>`).join("");

  $("#workoutTable").innerHTML = workouts.length ? `
    <table>
      <thead><tr><th>日期</th><th class="note">项目</th><th>开始</th><th>时长</th><th>平均心率</th><th>强度</th><th class="note">备注</th><th></th></tr></thead>
      <tbody>${workouts.map((w) => `
        <tr>
          <td>${fmtDate(w.date)}</td>
          <td class="note">${w.sport ? esc(w.sport) : dash}</td>
          <td>${w.start ? esc(w.start) : dash}</td>
          <td>${w.duration == null ? dash : fmtMin(w.duration)}</td>
          <td>${val(w.hr, "bpm")}</td>
          <td>${w.effort == null ? dash : `${w.effort}<span class="unit">/10</span>`}</td>
          <td class="note">${esc(w.note || "")}</td>
          <td><button class="icon-btn" data-act="del" data-col="workouts" data-id="${esc(w.id)}" aria-label="删除这次运动">×</button></td>
        </tr>`).join("")}
      </tbody>
    </table>` : `<p class="empty">还没有运动记录。练完一次后在上面填入数据，历次状态会按时间倒序排在这里。</p>`;
  const trend = workoutTrend(workouts);
  $("#workoutTrend").innerHTML = trend;
  $("#workoutTrend").hidden = !trend;
}

/* ================================================================ 技能 */
const SKILL_COLS = [["planned", "打算学"], ["learning", "正在学"], ["mastered", "已掌握"]];
const SKILL_EMPTY = {
  planned: "想学的东西先放在这里。",
  learning: "从「打算学」里挑一项开始吧。",
  mastered: "掌握的技能和它的成长轨迹会留在这里。",
};

function skillCard(s) {
  const id = esc(s.id);
  const move = (to, label, cls = "") => `<button class="btn small ${cls}" data-act="skill-move" data-id="${id}" data-to="${to}">${label}</button>`;
  const logs = [...(s.logs || [])].sort(newest);
  const timeline = logs.length ? `<ol class="timeline">${logs.map((l) => `
      <li><div class="entry"><time>${fmtDate(l.date)}</time><span class="log-text">${esc(l.text)}</span></div>
        <button class="icon-btn" aria-label="删除这条进展"
          data-act="sub-del" data-col="skills" data-id="${id}" data-sub="logs" data-sid="${esc(l.id)}">×</button></li>`).join("")}</ol>` : "";
  let meta = "", body = "", moves = "";

  if (s.status === "planned") {
    moves = move("learning", "开始学");
  } else if (s.status === "learning") {
    if (s.started) meta = `从 ${fmtDate(s.started, false)} 开始，第 ${daysSince(s.started) + 1} 天，${logs.length} 条进展`;
    body = `
      <form class="mini-form stack" data-form="log-new" data-id="${id}">
        <input name="text" placeholder="今天攻下了什么？" required aria-label="进展内容">
        <input type="date" name="date" value="${today()}" aria-label="日期">
        <button class="btn small primary">记下进展</button>
      </form>
      ${timeline || `<p class="muted small" style="margin:0">记下第一个小突破，轨迹会从这里长出来。</p>`}`;
    moves = move("mastered", "已掌握") + move("planned", "放回打算学", "quiet");
  } else {
    meta = `${s.mastered ? fmtDate(s.mastered, false) + "掌握，" : ""}共 ${logs.length} 条进展`;
    body = timeline ? fold(`k-${s.id}`, "查看成长轨迹", timeline) : "";
    moves = move("learning", "继续精进", "quiet");
  }

  return `
    <article class="card">
      <div class="card-top">
        <h3>${esc(s.name)}</h3>
        <button class="icon-btn" data-act="del" data-col="skills" data-id="${id}" aria-label="删除 ${esc(s.name)}">×</button>
      </div>
      ${s.note ? `<p class="by">${esc(s.note)}</p>` : ""}
      ${meta ? `<p class="muted small" style="margin:0">${meta}</p>` : ""}
      ${body}
      <div class="card-actions">${moves}</div>
    </article>`;
}

function renderSkills() {
  $("#skillBoard").innerHTML = SKILL_COLS.map(([st, label]) => {
    const list = S.skills.filter((s) => s.status === st)
      .sort((a, b) => (b.mastered || b.started || b.created || "").localeCompare(a.mastered || a.started || a.created || ""));
    return `<section class="col ${st === "learning" ? "active" : ""}">
      <h2>${label}<span class="count">${list.length}</span></h2>
      ${list.map(skillCard).join("") || `<p class="empty">${SKILL_EMPTY[st]}</p>`}
    </section>`;
  }).join("");
}

/* ================================================================ 今日 */
function renderToday() {
  const now = new Date(), t = today();
  $("#todayTitle").textContent = `${now.getMonth() + 1}月${now.getDate()}日，星期${WEEK[now.getDay()]}`;

  const readToday = readingOn(t);
  const ideasToday = S.ideas.filter((i) => i.date === t).length;
  const workoutsToday = S.workouts.filter((w) => w.date === t).length;
  const logsToday = sum(S.skills, (s) => (s.logs || []).filter((l) => l.date === t).length);
  const parts = [
    readToday && `读了 ${fmtMin(readToday)}`,
    ideasToday && `记下 ${ideasToday} 条观点`,
    workoutsToday && `练了 ${workoutsToday} 次`,
    logsToday && `留下 ${logsToday} 条技能进展`,
  ].filter(Boolean);
  $("#todayLine").textContent = parts.length ? `今天${parts.join("，")}。` : "今天还是空白的一页，从哪里开始都可以。";

  // 阅读
  const days = [...Array(7)].map((_, k) => {
    const d = new Date(); d.setDate(d.getDate() - (6 - k));
    const iso = isoDate(d);
    return { iso, day: WEEK[d.getDay()], min: readingOn(iso) };
  });
  const max = Math.max(60, ...days.map((d) => d.min));
  const reading = S.books.filter((b) => b.status === "reading");
  const readingPanel = `
    <section class="panel">
      <h2>阅读 <small>近 7 天 ${fmtMin(sum(days, (d) => d.min))}</small></h2>
      <div class="week">${days.map((d) => `
        <div class="${d.iso === t ? "is-today" : ""}" title="${fmtDate(d.iso)}：${fmtMin(d.min)}">
          <span class="slot"><i class="${d.min ? "has" : ""}" style="height:${Math.max(3, (d.min / max) * 100)}%"></i></span>
          <span>${d.iso === t ? "今" : d.day}</span>
        </div>`).join("")}</div>
      ${reading.length ? reading.map((b) => `
        <div class="quick">
          <div><strong>${esc(b.title)}</strong><span class="muted small">今天 ${fmtMin(minOn(b, t))}，累计 ${fmtMin(bookMin(b))}</span></div>
          <div class="quick-btns">${[15, 30, 60].map((m) =>
            `<button class="btn small" data-act="quick-read" data-id="${esc(b.id)}" data-min="${m}" aria-label="为《${esc(b.title)}》记录 ${m} 分钟">+${m}</button>`).join("")}</div>
        </div>`).join("") : `<p class="panel-foot">没有正在读的书。<button class="link-btn accent" data-act="nav" data-view="reading">去挑一本</button></p>`}
    </section>`;

  // 观点
  const recentIdeas = [...S.ideas].sort(newest).slice(0, 3);
  const ideasPanel = `
    <section class="panel">
      <h2>观点 <small>共 ${S.ideas.length} 条</small></h2>
      ${recentIdeas.length ? `<ul class="recent">${recentIdeas.map((i) => `
        <li><button data-act="goto-idea" data-id="${esc(i.id)}"><time>${fmtDate(i.date)}</time><span class="t">${esc(excerpt(i.text, 60))}</span></button></li>`).join("")}</ul>`
        : `<p class="muted small" style="margin:0">还没有观点。</p>`}
      <p class="panel-foot"><button class="link-btn accent" data-act="nav" data-view="ideas">写下一个想法</button></p>
    </section>`;

  // 运动
  const last = [...S.workouts].sort(workoutSort)[0];
  const month = S.workouts.filter((w) => daysSince(w.date) < 30);
  const stat = (label, v, u) => `<div><dt>${label}</dt><dd>${v == null ? "—" : `${v}<small>${u}</small>`}</dd></div>`;
  const workoutPanel = `
    <section class="panel">
      <h2>运动 <small>近 30 天 ${month.length} 次</small></h2>
      ${last ? `
        <p class="muted small" style="margin:0 0 10px">最近一次：${fmtDate(last.date)}${last.duration != null ? `，${fmtMin(last.duration)}` : ""}</p>
        <dl class="stats">${stat("项目", last.sport ? esc(last.sport) : null, "")}${stat("平均心率", last.hr, "bpm")}${stat("主观强度", last.effort, "/10")}</dl>`
        : `<p class="muted small" style="margin:0">还没有运动记录。</p>`}
      <p class="panel-foot"><button class="link-btn accent" data-act="nav" data-view="workouts">录入一次运动</button></p>
    </section>`;

  // 技能
  const learning = S.skills.filter((s) => s.status === "learning");
  const skillPanel = `
    <section class="panel">
      <h2>技能 <small>正在学 ${learning.length} 项</small></h2>
      ${learning.length ? `<ul class="recent">${learning.map((s) => {
        const lastLog = [...(s.logs || [])].sort(newest)[0];
        return `<li><button data-act="nav" data-view="skills"><span class="t">${esc(s.name)}</span>
          <time>${lastLog ? `最近进展：${fmtDate(lastLog.date, false)}，${esc(excerpt(lastLog.text, 20))}` : "还没有进展记录"}</time></button></li>`;
      }).join("")}</ul>` : `<p class="muted small" style="margin:0">没有正在学的技能。</p>`}
      <p class="panel-foot"><button class="link-btn accent" data-act="nav" data-view="skills">去技能板块</button></p>
    </section>`;

  $("#todayGrid").innerHTML = readingPanel + ideasPanel + workoutPanel + skillPanel;
}

/* ================================================================ 交互 */
function switchView(v) {
  if (!document.getElementById("view-" + v)) v = "today";
  UI.view = v;
  $$(".view").forEach((s) => s.classList.toggle("on", s.id === "view-" + v));
  $$(".nav button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  history.replaceState(null, "", "#" + v);
  window.scrollTo(0, 0);
}

function setBookQuery(q) {
  UI.bookQuery = q;
  $("#bookSearch").value = q;
  if (UI.view !== "reading") switchView("reading");
  renderReading();
}

function fillDates(root) {
  $$('input[type="date"]', root).forEach((i) => { if (!i.value) i.value = today(); });
}

const MOVE_MSG = {
  reading: "开始读了", done: "读完了，已归档", backlog: "已放回打算读",
  learning: "开始学了", mastered: "已掌握，轨迹已保存", planned: "已放回打算学",
};
const DEL_WHAT = {
  books: "这本书和它的全部阅读记录", ideas: "这条观点", workouts: "这次运动记录", skills: "这项技能和它的全部进展",
};

const ACTIONS = {
  nav: (el) => switchView(el.dataset.view),
  "book-move": (el) => act(() => api("PUT", `/api/books/${el.dataset.id}`, { status: el.dataset.to }), MOVE_MSG[el.dataset.to]),
  "skill-move": (el) => act(() => api("PUT", `/api/skills/${el.dataset.id}`, { status: el.dataset.to }), MOVE_MSG[el.dataset.to]),
  del: (el) => {
    if (!confirm(`确定删除${DEL_WHAT[el.dataset.col]}吗？删除后无法恢复。`)) return;
    act(() => api("DELETE", `/api/${el.dataset.col}/${el.dataset.id}`), "已删除");
  },
  "sub-del": (el) => {
    if (!confirm("确定删除这条记录吗？")) return;
    const { col, id, sub, sid } = el.dataset;
    act(() => api("DELETE", `/api/${col}/${id}/${sub}/${sid}`), "已删除");
  },
  "quick-read": (el) => act(
    () => api("POST", `/api/books/${el.dataset.id}/sessions`, { minutes: Number(el.dataset.min), date: today() }),
    `已记录 ${el.dataset.min} 分钟`),
  "tag-filter": (el) => {
    const q = "#" + el.dataset.tag;
    setBookQuery(UI.bookQuery === q ? "" : q);
  },
  "goto-tag": (el) => setBookQuery("#" + el.dataset.tag),
  "goto-book": (el) => { const b = find("books", el.dataset.id); if (b) setBookQuery(b.title); },
  "goto-idea": (el) => {
    const node = document.getElementById("idea-" + el.dataset.id);
    if (!node) return;
    if (UI.view !== "ideas") switchView("ideas");
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    node.classList.remove("flash");
    void node.offsetWidth;
    node.classList.add("flash");
  },
  "idea-extend": (el) => {
    const f = ideaForm();
    f.querySelector('input[value="extends"]').checked = true;
    renderIdeaForm();
    f.elements.parent.value = el.dataset.id;
    window.scrollTo({ top: 0, behavior: "smooth" });
    f.elements.text.focus({ preventScroll: true });
  },
  "link-add": () => {
    const v = $("#linkSelect").value;
    if (!v) return toast("先在下拉框里选一个要连接的对象", true);
    if (!UI.pendingLinks.includes(v)) UI.pendingLinks.push(v);
    $("#linkSelect").value = "";
    renderIdeaForm();
  },
  "link-remove": (el) => {
    UI.pendingLinks = UI.pendingLinks.filter((r) => r !== el.dataset.ref);
    renderIdeaForm();
  },
};

const FORMS = {
  "book-new": (f, v) => act(async () => {
    await api("POST", "/api/books", { title: v.title, author: v.author, tags: v.tags });
    f.reset();
    f.elements.title.focus();
  }, "已加入打算读"),

  session: (f, v) => act(
    () => api("POST", `/api/books/${f.dataset.id}/sessions`, { minutes: v.minutes, date: v.date }),
    `已记录 ${v.minutes} 分钟`),

  "idea-new": (f, v) => {
    const body = { text: v.text, date: v.date, relation: v.relation };
    if (v.relation === "extends") body.parent = v.parent;
    if (v.relation === "connects") {
      if (!UI.pendingLinks.length) return toast("先选择要连接的对象，再点「添加」", true);
      body.links = UI.pendingLinks;
    }
    act(async () => {
      await api("POST", "/api/ideas", body);
      f.reset();
      UI.pendingLinks = [];
      fillDates(f);
    }, "已记下");
  },

  "workout-new": (f, v) => act(async () => {
    await api("POST", "/api/workouts", v);
    f.reset();
    fillDates(f);
  }, "已保存这次运动"),

  "skill-new": (f, v) => act(async () => {
    await api("POST", "/api/skills", { name: v.name, note: v.note });
    f.reset();
  }, "已加入打算学"),

  "log-new": (f, v) => act(
    () => api("POST", `/api/skills/${f.dataset.id}/logs`, { text: v.text, date: v.date }),
    "进展已记下"),
};

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el || !ACTIONS[el.dataset.act]) return;
  e.preventDefault();
  ACTIONS[el.dataset.act](el, e);
});

document.addEventListener("submit", (e) => {
  const f = e.target.closest("form[data-form]");
  if (!f) return;
  e.preventDefault();
  FORMS[f.dataset.form]?.(f, Object.fromEntries(new FormData(f)));
});

document.addEventListener("toggle", (e) => {
  const key = e.target.dataset?.key;
  if (!key) return;
  e.target.open ? UI.open.add(key) : UI.open.delete(key);
}, true);

document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.matches("textarea")) {
    e.preventDefault();
    e.target.form?.requestSubmit();
  }
});

ideaForm().addEventListener("change", (e) => {
  if (e.target.name === "relation") renderIdeaForm();
});

$("#bookSearch").addEventListener("input", (e) => {
  UI.bookQuery = e.target.value;
  renderReading();
});

window.addEventListener("hashchange", () => {
  const v = location.hash.slice(1);
  if (v && v !== UI.view) switchView(v);
});

/* ================================================================ 启动 */
switchView(location.hash.slice(1) || "today");
fillDates(document);
refresh().catch((e) => toast(`无法读取数据：${e.message}。请确认 app.py 正在运行。`, true));
