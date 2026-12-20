// Запуск: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

const SAMPLE = {
  summary: {total: 2, high: 1, medium: 0, low: 1, sources_checked: ["GitHub"]},
  groups: {
    "Утечки данных": [{id: 1, title: "Утечка: <b>X</b>", url: "https://haveibeenpwned.com/", description: "d", source: "HIBP",
      confidence: 0.95, risk: "high", recommendation: {text: "Смените пароль", url: "https://haveibeenpwned.com/"}}],
    "Аккаунты и профили": [{id: 2, title: "GitHub: @ivan", url: "javascript:alert(1)", description: "x", source: "GitHub",
      confidence: 0.45, risk: "low", recommendation: {text: "Удалите", url: null}}],
  },
  disclaimer: "Дисклеймер",
};

function setup(fetchImpl, formData) {
  const els = {};
  const el = (id) => (els[id] ||= {id, hidden: false, innerHTML: "", textContent: "", disabled: false, listeners: {},
    addEventListener(t, f) { this.listeners[t] = f; }, scrollIntoView() {}});
  const data = {full_name: " Иван ", city: "", emails: "a@b.com", phones: "", nicknames: "ivan, ,x", consent: "on", ...formData};
  const ctx = {
    document: {getElementById: el},
    window: {API_URL: "http://api.test"},
    FormData: class { get(k) { return data[k] ?? null; } },
    fetch: fetchImpl,
    String, Object, Math, JSON, Error, TypeError, RegExp,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const submit = () => els.form.listeners.submit({preventDefault() {}, target: {}});
  return {els, submit, ctx};
}

const ok = (body) => async () => ({ok: true, status: 200, json: async () => body});
const fail = (status, body) => async () => ({ok: false, status, json: async () => { if (body === undefined) throw new SyntaxError("x"); return body; }});

test("отправляет очищенное тело запроса на /api/audit", async () => {
  let sent;
  const {submit} = setup(async (url, opts) => { sent = {url, body: JSON.parse(opts.body), opts}; return {ok: true, json: async () => SAMPLE}; });
  await submit();
  assert.equal(sent.url, "http://api.test/api/audit");
  assert.equal(sent.opts.method, "POST");
  assert.deepEqual(sent.body, {full_name: "Иван", city: null, emails: ["a@b.com"], phones: [], nicknames: ["ivan", "x"], consent: true});
});

test("не отправляет больше 5 никнеймов", async () => {
  let sent;
  const {submit} = setup(async (u, o) => { sent = JSON.parse(o.body); return {ok: true, json: async () => SAMPLE}; }, {nicknames: "a,b,c,d,e,f,g"});
  await submit();
  assert.equal(sent.nicknames.length, 5);
});

test("отчёт: сводка, группы, дисклеймер", async () => {
  const {els, submit} = setup(ok(SAMPLE));
  await submit();
  assert.equal(els.report.hidden, false);
  assert.match(els.summary.innerHTML, /Всего: <b>2<\/b>/);
  assert.match(els.summary.innerHTML, /Высокий/);
  assert.match(els.groups.innerHTML, /Утечки данных \(1\)/);
  assert.match(els.groups.innerHTML, /уверенность сопоставления: 95%/);
  assert.equal(els.disclaimer.textContent, "Дисклеймер");
});

test("экранирует HTML и блокирует небезопасные ссылки", async () => {
  const {els, submit} = setup(ok(SAMPLE));
  await submit();
  assert.ok(!els.groups.innerHTML.includes("<b>X</b>"));
  assert.match(els.groups.innerHTML, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.ok(!els.groups.innerHTML.includes("javascript:"));
  assert.match(els.groups.innerHTML, /href="#"/);
  assert.match(els.groups.innerHTML, /rel="noopener noreferrer"/);
});

test("ссылка «Подробнее» только если есть recommendation.url", async () => {
  const {els, submit} = setup(ok(SAMPLE));
  await submit();
  assert.equal((els.groups.innerHTML.match(/Подробнее/g) || []).length, 1);
});

test("сообщение сервера (400) показывается пользователю", async () => {
  const {els, submit} = setup(fail(400, {detail: "Необходимо согласие"}));
  await submit();
  assert.equal(els.error.hidden, false);
  assert.equal(els.error.textContent, "Необходимо согласие");
  assert.equal(els.groups ? els.groups.innerHTML : "", "");
});

test("422 со списком ошибок -> общее сообщение", async () => {
  const {els, submit} = setup(fail(422, {detail: [{loc: ["body", "email"]}]}));
  await submit();
  assert.equal(els.error.textContent, "Проверьте введённые данные");
});

test("429 показывает текст лимита", async () => {
  const {els, submit} = setup(fail(429, {detail: "Слишком много запросов"}));
  await submit();
  assert.equal(els.error.textContent, "Слишком много запросов");
});

test("5xx без JSON -> понятное сообщение", async () => {
  const {els, submit} = setup(fail(500));
  await submit();
  assert.equal(els.error.textContent, "Ошибка сервера, попробуйте позже");
});

test("сеть недоступна -> сообщение про запуск бэкенда", async () => {
  const {els, submit} = setup(async () => { throw new TypeError("Failed to fetch"); });
  await submit();
  assert.match(els.error.textContent, /бэкенд запущен/);
});

test("кнопка блокируется на время запроса и возвращается", async () => {
  let during;
  const {els, submit} = setup(async () => { during = {d: els.submit.disabled, t: els.submit.textContent}; return {ok: true, json: async () => SAMPLE}; });
  await submit();
  assert.deepEqual(during, {d: true, t: "Идёт поиск…"});
  assert.equal(els.submit.disabled, false);
  assert.equal(els.submit.textContent, "Запустить аудит");
});

test("повторный запуск скрывает прошлую ошибку", async () => {
  let n = 0;
  const {els, submit} = setup(async () => (++n === 1 ? {ok: false, status: 400, json: async () => ({detail: "err"})} : {ok: true, json: async () => SAMPLE}));
  await submit();
  assert.equal(els.error.hidden, false);
  await submit();
  assert.equal(els.error.hidden, true);
});

test("в отчёте есть пояснение цветов риска", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const legend = html.slice(html.indexOf('id="legend"'));
  assert.ok(html.indexOf('id="legend"') > html.indexOf('id="summary"') && html.indexOf('id="legend"') < html.indexOf('id="groups"'));
  for (const [cls, label] of [["high", "Высокий"], ["medium", "Средний"], ["low", "Низкий"]])
    assert.match(legend, new RegExp(`<span class="badge ${cls}">${label}</span>`));
  assert.match(legend, /не доказывает/);
});

const item = (id, source, risk, title) => ({id, title, url: `https://e.com/${id}`, description: "d", source, confidence: 0.4, risk,
  recommendation: {text: "Удалите", url: null}});

test("несколько почт и телефонов уходят списками (до 5)", async () => {
  let sent;
  const {submit} = setup(async (u, o) => { sent = JSON.parse(o.body); return {ok: true, json: async () => SAMPLE}; },
    {emails: "a@b.com, c@d.org ,", phones: "+7 900 000-00-01,+7 900 000-00-02", nicknames: ""});
  await submit();
  assert.deepEqual(sent.emails, ["a@b.com", "c@d.org"]);
  assert.deepEqual(sent.phones, ["+7 900 000-00-01", "+7 900 000-00-02"]);
  const big = setup(async (u, o) => { sent = JSON.parse(o.body); return {ok: true, json: async () => SAMPLE}; }, {phones: "1,2,3,4,5,6,7"});
  await big.submit();
  assert.equal(sent.phones.length, 5);
});

test("несколько находок одного сервиса — сворачиваемый список", async () => {
  const data = {...SAMPLE, groups: {"Аккаунты и профили": [item(1, "Steam", "low", "Steam: A"), item(2, "Steam", "medium", "Steam: B"),
    item(3, "Steam", "low", "Steam: C"), item(4, "GitHub", "low", "GitHub: @x")]}};
  const {els, submit} = setup(ok(data));
  await submit();
  const html = els.groups.innerHTML;
  assert.equal((html.match(/<details class="multi">/g) || []).length, 1);
  assert.match(html, /<summary>.*Steam: найдено 3<\/summary>/);
  assert.match(html, /badge medium">Средний<\/span>Steam: найдено 3/);
  for (const t of ["Steam: A", "Steam: B", "Steam: C"]) assert.ok(html.indexOf(t) > html.indexOf("<details"));
  assert.ok(html.indexOf("GitHub: @x") > html.indexOf("</details>"));
  assert.ok(!/<details[^>]*open/.test(html));
});

test("одиночная находка сервиса не сворачивается", async () => {
  const {els, submit} = setup(ok(SAMPLE));
  await submit();
  assert.ok(!els.groups.innerHTML.includes("<details"));
});
