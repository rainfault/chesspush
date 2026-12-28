// Isolated WebView2 profile, actual SQLite, Chessground and UCI.
import { chromium, expect as baseExpect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve, join, sep } from "node:path";
const expect = baseExpect.configure({ timeout: 12000 });
const profile = process.env.CHESSPUSH_TEST_DATA,
  endpoint = process.env.CHESSPUSH_TEST_CDP,
  artifacts = process.env.CHESSPUSH_TRAINING_ARTIFACTS;
if (!profile || !endpoint || !resolve(profile).startsWith(resolve(".qa") + sep))
  throw Error("Use the isolated native runner");
const engine = resolve(
  process.env.CHESSPUSH_STOCKFISH ?? ".qa/review-stockfish.exe",
);
if (!engine.startsWith(resolve(".qa") + sep))
  throw Error("Use a test engine under .qa");
await promisify(execFile)(
  resolve("src-tauri/target/debug/examples/statistics_fixture.exe"),
  [profile, "--review-pages"],
  { windowsHide: true },
);
const browser = await chromium.connectOverCDP(endpoint);
const page = browser.contexts()[0].pages()[0];
page.setDefaultTimeout(12000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
console.log(artifacts);
const native = (cmd, args = {}) =>
  page.evaluate(
    ([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args),
    [cmd, args],
  );
const nav = () =>
  page
    .locator(".app-header")
    .getByRole("button", { name: "Разбор партий" })
    .click();
const ui = page.locator(".review-ui");
const btn = (name) => ui.getByRole("button", { name, exact: true });
const shot = (name) =>
  page.screenshot({ path: join(artifacts, name + ".png"), fullPage: true });
const ply = (n) => ui.locator(`[data-ply="${n}"]`);
const board = ui.locator(".workspace cg-board");
async function move(from, to, drag) {
  const b = await board.boundingBox();
  const point = (s) => [
    b.x + ((s.charCodeAt(0) - 96.5) * b.width) / 8,
    b.y + ((8.5 - Number(s[1])) * b.height) / 8,
  ];
  if (!drag) {
    await page.mouse.click(...point(from));
    await page.mouse.click(...point(to));
    return;
  }
  await page.mouse.move(...point(from));
  await page.mouse.down();
  await page.mouse.move(...point(to), { steps: 12 });
  await page.mouse.up();
}
try {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForSelector(".app-header");
  await native("statistics_engine_pause", { paused: true });
  await native("statistics_engine_save", {
    config: {
      path: engine,
      threads: 1,
      hash_mb: 32,
      profile: "quick",
      custom_nodes: 15000,
      custom_movetime_ms: 200,
      syzygy_path: null,
    },
  });
  await nav();
  await expect(ui.locator("tbody tr")).toHaveCount(25);
  const list = ui.locator(".table");
  const pagination = ui.locator(".review-pagination");
  await expect(pagination).toContainText("1–25 из 57");
  for (const [width, height] of [
    [900, 700],
    [1440, 960],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    const positions = () =>
      ui
        .locator(".list-header, .filters, thead, .review-pagination")
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    const before = await positions();
    const rect = await list.boundingBox();
    expect(rect.y + rect.height).toBeGreaterThan(height - 60);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight),
    ).toBeLessThanOrEqual(height);
    await list.hover();
    await page.mouse.wheel(0, 1800);
    await expect
      .poll(() => list.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(300);
    expect(await positions()).toEqual(before);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await shot("scroll-" + width);
    await btn("Следующая страница партий").click();
    await expect(ui.locator("main")).toHaveAttribute("aria-busy", "false");
    await expect(pagination).toContainText("26–50 из 57");
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    await btn("Предыдущая страница партий").click();
    await expect(ui.locator("main")).toHaveAttribute("aria-busy", "false");
  }
  const search = ui.getByLabel("Поиск дебюта");
  await search.fill("сицил");
  await expect(ui.locator(".results .mini cg-board")).toBeVisible();
  await expect(ui.locator(".entries button").first()).toContainText(
    "Сицилианская",
  );
  await search.fill("e4 e5 Nf3 d6");
  await expect(ui.locator(".entries button").first()).toContainText("Филидора");
  await search.press("Enter");
  await expect(ui.locator("tbody tr")).toHaveCount(1);
  await page.reload();
  await nav();
  await expect(search).toHaveValue(/Филидора/);
  await expect(ui.locator("tbody tr")).toHaveCount(1);
  await btn("Убрать дебют").click();
  await expect(ui.locator("tbody tr")).toHaveCount(25);
  await shot("list");
  await ui.locator('[data-game-id*="stOp0001"] button').click();
  await expect(ply(1)).toHaveAttribute("aria-current", "step");
  await expect(ui).not.toContainText("Stockfish");
  await expect(ply(33)).toHaveCount(1);
  const keys = ["1", "2", "3", "4", "5", "6", "7"];
  const labels = [
    "Зевок",
    "Ошибка",
    "Неточность",
    "Без замечаний",
    "Интересный ход",
    "Хороший ход",
    "Бриллиант",
  ];
  for (const [i, key] of keys.entries()) {
    await page.keyboard.press(key);
    await expect(ply(1)).toHaveAttribute("title", `1.e4 · ${labels[i]}`);
    await expect(ply(1)).toHaveAttribute("aria-current", "step");
  }
  await page.keyboard.press("7");
  await expect(ply(1)).toHaveAttribute("title", /Без оценки/);
  await page.keyboard.press("Alt+3");
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  await page.keyboard.press("1");
  await page
    .getByRole("button", { name: "Закрыть настройки", exact: true })
    .click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("6");
  await expect(ply(2)).toHaveAttribute("title", /Хороший ход/);
  await page.keyboard.press("6");
  await expect(ui.locator(".progress-link")).toContainText("0 / 33");
  const ground = ui.locator(".workspace .cg-wrap");
  await ui.getByTitle("Перевернуть доску").click();
  await expect(ground).toHaveClass(/orientation-black/);
  await ui.getByTitle("Перевернуть доску").click();
  await expect(ground).toHaveClass(/orientation-white/);
  await ply(17).click();
  await btn("Критическая позиция").click();
  await btn("=").click();
  await ui.locator(".addbranch").click();
  await expect(ply(18)).toHaveCount(0);
  await expect(ui.locator(".notation button")).toHaveCount(17);
  await page.keyboard.press("5");
  await ui.getByLabel("Мой вариант").fill("9…b5 10.Nxb5");
  await ui.getByLabel("Мой вариант").press("Enter");
  await btn("−2").click();
  await btn("Сохранить ветвь").click();
  await expect(ui.locator(".lineitem")).toHaveCount(1);
  await ply(18).click();
  await btn("Неточность").click();
  await btn("Критическая позиция").click();
  await btn("+2").click();
  await ui.locator(".addbranch").click();
  await move("c3", "b5", true);
  await expect(ui.getByLabel("Мой вариант")).toHaveValue("10.Nxb5");
  await move("c6", "b5", false);
  await expect(ui.getByLabel("Мой вариант")).toHaveValue("10.Nxb5 cxb5");
  await btn("+4").click();
  await btn("Сохранить ветвь").click();
  await expect(ui.locator(".lineitem.added")).toContainText("cxb5");
  const box = await board.boundingBox();
  await page.mouse.move(
    box.x + (box.width * 2.5) / 8,
    box.y + (box.height * 5.5) / 8,
  );
  await page.mouse.down({ button: "right" });
  await page.mouse.move(
    box.x + (box.width * 1.5) / 8,
    box.y + (box.height * 3.5) / 8,
    { steps: 10 },
  );
  await page.mouse.up({ button: "right" });
  const arrows = ground.locator("svg.cg-shapes line");
  await expect(arrows).toHaveCount(1);
  await shot("critical");
  await ui.locator(".addbranch").click();
  await expect(arrows).toHaveCount(0);
  await expect(ui.locator(".lineitem")).toHaveCount(0);
  await expect(ui.locator(".notation button")).toHaveCount(18);
  await page.keyboard.press("ArrowRight");
  await expect(ply(19)).toHaveCount(0);
  await ui.getByLabel("Мой вариант").fill("10.O-O-O bxc4 11.Qxc4");
  await ui.getByLabel("Мой вариант").press("Enter");
  await btn("−4").click();
  await shot("calculating");
  await btn("Сохранить ветвь").click();
  await expect(ui.locator(".lineitem")).toHaveCount(2);
  await ui.locator(".addbranch").click();
  await btn("Отмена").click();
  await expect(arrows).toHaveCount(1);
  await expect(ui.locator(".lineitem")).toHaveCount(2);
  await expect(ply(18)).toHaveAttribute("aria-current", "step");
  await expect(ply(33)).toHaveCount(1);
  await btn("Заметки и теги").click();
  await ui.getByLabel("Комментарий к ходу").pressSequentially("1234567");
  await expect(ui.getByLabel("Комментарий к ходу")).toHaveValue("1234567");
  await ui.getByLabel("Комментарий к ходу").fill("Проверить взятия");
  for (const [scope, tag] of [
    ["позиции", "Жертва"],
    ["партии", "Опера"],
  ]) {
    await btn("Теги " + scope).click();
    await ui.getByLabel("Новый тег").fill(tag);
    await btn("Готово").click();
    await expect(ui.locator(".notes")).toContainText(tag);
  }
  await btn("В знания").click();
  await btn("Вариант").click();
  await ui.getByLabel("Сохранить вариант").selectOption("1");
  await btn("Сохранить").click();
  await expect(btn("В знаниях")).toBeVisible();
  await ui.getByTitle("Свернуть заметки").click();
  await expect(ui.locator(".progress-link")).toContainText("1 / 33");
  await expect(ply(18)).toHaveAttribute("title", /Неточность/);
  await expect(btn("Завершить разбор")).toHaveCount(0);
  const game = (
    await native("game_review_list", { request: { in_progress: true } })
  ).rows[0];
  const read = () =>
    native("game_review_open", {
      gameId: game.game_id,
      accountId: game.account_id,
      sourceRevision: game.source_revision,
    });
  const before = await read();
  const node = before.source_nodes[18].node_id;
  expect(
    before.document.metadata.studio.entries[node].lines.map((l) => l.guess),
  ).toEqual([400, -400]);
  expect(before.document.metadata.studio.entries[node].point).toBe(200);
  expect(before.knowledge[node]).toHaveLength(1);
  await expect(
    native("game_review_mark", {
      gameId: game.game_id,
      accountId: game.account_id,
      sourceRevision: game.source_revision,
      reviewed: true,
    }),
  ).rejects.toBeTruthy();
  await ui.locator(".advance").click();
  for (let i = 0; i < 32; i++) await ui.locator(".advance").click();
  await btn("Завершить разбор").click();
  await expect(ui.locator(".plot")).toBeVisible();
  await expect(ui.locator(".engine-status")).toHaveCount(0, { timeout: 45000 });
  await expect(ui.locator(".plot polyline.cpu")).toHaveAttribute(
    "points",
    /.*,.* .*,.*/,
  );
  await expect(ui.locator(".plot .dot.mine")).toHaveCount(2);
  await expect(ui.locator(".plot polyline.mine")).toHaveAttribute(
    "points",
    /.*,.* .*,.*/,
  );
  await shot("chart");
  await ui.getByTitle("Развернуть график").click();
  await btn("Отметка 9…b5").click();
  await expect(ui.locator(".selected")).toContainText("9…b5");
  await shot("expanded");
  await ui.getByTitle("Свернуть график").click();
  await ui.locator(".record .lineitem").last().click();
  await expect(ui.locator(".steps button")).toHaveCount(3);
  await expect(
    ui.locator(".which button").last().locator(".cpu"),
  ).not.toHaveText("—");
  await ui.locator(".steps button").first().click();
  await shot("branches");
  await btn("Карточка партии").click();
  await ui.getByLabel("Вывод по партии").fill("Искать защиты");
  await btn("Разобранные партии").click();
  await expect(ui.locator(".reviewed")).toHaveCount(1);
  await btn("Карточка партии").click();
  await expect(ui.getByLabel("Вывод по партии")).toHaveValue("Искать защиты");
  await ui.locator(".moments button").filter({ hasText: "9…b5" }).click();
  await expect(ui.locator(".mycomment")).toContainText("Проверить взятия");
  await expect(ui.locator(".engine-status")).toHaveCount(0);
  await shot("card");
  await page.setViewportSize({ width: 900, height: 700 });
  await page.getByRole("button", { name: "Настройки", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  await settings.getByRole("tab", { name: "Внешний вид", exact: true }).click();
  await settings.getByLabel("Тема", { exact: true }).selectOption("dark");
  await settings
    .getByRole("button", { name: "Закрыть настройки", exact: true })
    .click();
  await btn("Открыть разбор").click();
  await expect(ui.locator(".plot")).toBeVisible();
  await shot("compact");
  await btn("Продолжить разбор").click();
  await ui.locator(".addbranch").click();
  await expect(ui.locator(".concealed")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(900);
  await shot("compact-branch");
  expect(errors).toEqual([]);
  console.log(
    "PASS search, reload, real moves, cutoff, independent forecasts, tags, knowledge, grades, Stockfish, chart, card, dark theme",
  );
} catch (e) {
  await shot("failure").catch(() => {});
  console.log(errors, await ui.innerText().catch(() => ""));
  throw e;
} finally {
  await browser.close();
}
