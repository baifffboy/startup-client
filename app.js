const RISK = {low: "Низкий", medium: "Средний", high: "Высокий"};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : "#");
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 5);

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = {
    full_name: f.get("full_name").trim() || null,
    city: f.get("city").trim() || null,
    emails: list(f.get("emails")),
    phones: list(f.get("phones")),
    nicknames: list(f.get("nicknames")),
    consent: f.get("consent") === "on",
  };
  const err = $("error"), btn = $("submit");
  err.hidden = true; btn.disabled = true; btn.textContent = "Идёт поиск…";
  try {
    const r = await fetch(`${window.API_URL}/api/audit`, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
    });
    let data = null;
    try { data = await r.json(); } catch (_) { /* ответ не JSON */ }
    if (!r.ok) {
      const d = data && data.detail;
      throw new Error(typeof d === "string" ? d : r.status >= 500 ? "Ошибка сервера, попробуйте позже" : "Проверьте введённые данные");
    }
    render(data);
  } catch (ex) {
    err.textContent = ex instanceof TypeError ? "Не удалось связаться с сервером. Проверьте, что бэкенд запущен." : ex.message;
    err.hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = "Запустить аудит";
  }
});

function render(d) {
  const s = d.summary;
  $("summary").innerHTML =
    `<span class="pill">Всего: <b>${s.total}</b></span>` +
    ["high", "medium", "low"].map((k) => `<span class="pill"><span class="badge ${k}">${RISK[k]}</span>${s[k]}</span>`).join("");
  $("groups").innerHTML = Object.entries(d.groups).map(([name, items]) =>
    `<div class="group"><h2>${esc(name)} (${items.length})</h2>${renderItems(items)}</div>`).join("");
  $("disclaimer").textContent = d.disclaimer;
  $("report").hidden = false;
  $("report").scrollIntoView({behavior: "smooth"});
}

function itemHtml(i) {
  return `
      <div class="item">
        <span class="badge ${esc(i.risk)}">${RISK[i.risk] || ""}</span>
        <a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>
        <p>${esc(i.description)}</p>
        <p class="meta">Источник: ${esc(i.source)} · уверенность сопоставления: ${Math.round(i.confidence * 100)}%</p>
        <p class="rec">Что делать: ${esc(i.recommendation.text)}
          ${i.recommendation.url ? `<a href="${esc(safeUrl(i.recommendation.url))}" target="_blank" rel="noopener noreferrer">Подробнее</a>` : ""}</p>
      </div>`;
}

// Если у одного сервиса несколько находок, показываем «Сервис: список» со сворачиванием.
function renderItems(items) {
  const bySource = new Map();
  items.forEach((i) => bySource.set(i.source, [...(bySource.get(i.source) || []), i]));
  const rank = {high: 0, medium: 1, low: 2};
  return [...bySource.entries()].map(([source, list]) => {
    if (list.length === 1) return itemHtml(list[0]);
    const top = list.reduce((a, b) => (rank[b.risk] < rank[a.risk] ? b : a)).risk;
    return `<details class="multi"><summary><span class="badge ${esc(top)}">${RISK[top] || ""}</span>${esc(source)}: найдено ${list.length}</summary>${list.map(itemHtml).join("")}</details>`;
  }).join("");
}
