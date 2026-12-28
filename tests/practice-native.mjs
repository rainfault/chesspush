// Run through tools/check-repertoire-training.mjs in a disposable native profile.
import { chromium, expect as baseExpect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

const expect = baseExpect.configure({ timeout: 20000 });
const profile = process.env.CHESSPUSH_TEST_DATA;
const endpoint = process.env.CHESSPUSH_TEST_CDP;
const artifacts = process.env.CHESSPUSH_TRAINING_ARTIFACTS;
if (!profile || !endpoint || !resolve(profile).startsWith(resolve(".qa") + sep))
  throw new Error("Use the isolated native runner");
const stockfish = resolve(
  process.env.CHESSPUSH_STOCKFISH ?? ".qa/practice-stockfish.exe",
);
if (!stockfish.startsWith(resolve(".qa") + sep))
  throw new Error("Place the test engine in .qa");
await promisify(execFile)(
  "cargo",
  [
    "run",
    "--quiet",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--no-default-features",
    "--example",
    "statistics_fixture",
    "--",
    profile,
  ],
  { windowsHide: true, timeout: 180000 },
);
const browser = await chromium.connectOverCDP(endpoint);
const page = browser.contexts()[0].pages()[0];
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.setViewportSize({ width: 1440, height: 960 });
await page.waitForFunction(
  () =>
    window.__TAURI_INTERNALS__?.invoke && document.querySelector(".app-header"),
);
const native = (cmd, args = {}) =>
  page.evaluate(
    ([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args),
    [cmd, args],
  );
const nav = (name) =>
  page
    .getByRole("navigation", { name: "Разделы" })
    .getByRole("button", { name, exact: true })
    .click();
const practice = page.locator("main.practice:visible");
const button = (name) => practice.getByRole("button", { name, exact: true });
const board = practice.locator("cg-board");
const db = new DatabaseSync(join(profile, "chesspush.sqlite3"), {
  readOnly: true,
});
const count = () =>
  db.prepare("SELECT count(*) AS n FROM practice_attempts").get().n;
const facts = () =>
  db.prepare("SELECT id,data FROM statistics_games ORDER BY id").all();
const original = facts();
const snap = (name) =>
  page.screenshot({ path: join(artifacts, `${name}.png`) });
async function play(from, to, drag = false, surface = board) {
  await surface.scrollIntoViewIfNeeded();
  const b = await surface.boundingBox();
  const point = (s) => [
    b.x + ((s.charCodeAt(0) - 96.5) * b.width) / 8,
    b.y + ((8.5 - Number(s[1])) * b.height) / 8,
  ];
  if (drag) {
    await page.mouse.move(...point(from));
    await page.mouse.down();
    await page.mouse.move(...point(to), { steps: 12 });
    await page.mouse.up();
  } else {
    await page.mouse.click(...point(from));
    await page.mouse.click(...point(to));
  }
}
try {
  const list = await native("game_review_list", { request: {} });
  const row = list.rows.find((r) => r.game_id.includes("stFo0001"));
  await nav("Разбор партий");
  await page
    .locator(`[data-game-id="${row.game_id}"]`)
    .getByRole("button")
    .click();
  const review = await native("game_review_open", {
    gameId: row.game_id,
    accountId: row.account_id,
    sourceRevision: row.source_revision,
  });
  const node = page.locator(
    `[data-knowledge-node="${review.source_nodes[2].node_id}"]`,
  );
  await page.getByRole("button", { name: "Заметки и теги" }).click();
  await page.getByRole("button", { name: "Дерево вариантов" }).click();
  await node.click();
  await expect(node).toHaveAttribute("aria-current", "step");
  await page
    .getByRole("button", { name: "Решить заново", exact: true })
    .click();
  await expect(board).toBeVisible();
  await expect(practice).not.toContainText(/Qh4|g4|0-1/);
  await play("g2", "g4", true);
  await expect(practice.locator(".practice-verdict")).toHaveText("Без оценки");
  await expect(practice).toContainText("В партии: g4");
  await button("Завершить").click();
  expect(count()).toBe(1);
  console.log(
    "PASS review → hidden personal prompt → Chessground drag → unverified game move",
  );

  await native("statistics_engine_save", {
    config: {
      path: stockfish,
      threads: 1,
      hash_mb: 32,
      profile: "quick",
      custom_nodes: 15000,
      custom_movetime_ms: 400,
    },
  });
  const filter = { speed: "blitz", account_id: row.account_id };
  const overview = () => native("practice_overview", { filter });
  await expect
    .poll(async () => (await overview()).analysed, { timeout: 90000 })
    .toBe(1);
  const data = await overview();
  expect(data.games).toBe(1);
  const event = data.suggestions.find((e) => e.source.ply === 2);
  expect(event.loss).toBeGreaterThan(10);
  expect(data.suggestions.length).toBeLessThanOrEqual(3);
  await practice.getByLabel("Контроль тренировки").selectOption("blitz");
  await expect(practice).toContainText("Проанализировано партий: 1 / 1");
  await practice
    .locator("tbody tr")
    .filter({ hasText: "2." })
    .getByText("Решить", { exact: true })
    .click();
  await expect(board).toBeVisible();
  await expect(practice).not.toContainText(/Qh4|g4|0-1/);
  await button("В повторение").click();
  await expect(button("Убрать из повторения")).toBeVisible();
  await play("g2", "g4");
  await expect(practice.locator(".practice-verdict")).toHaveText("Ошибка");
  await expect(practice.locator(".practice-results")).toContainText("Qh4#");
  await practice.getByLabel("Причина в партии").selectOption("threat");
  await expect(practice.getByLabel("Причина в партии")).toHaveValue("threat");
  await snap("comparison");
  await button("‹ К тренировкам").click();
  await button("Слабые места").click();
  await expect(practice).toContainText("Моя отметка · Не заметил угрозу");
  await button("Дебют").click();
  await practice
    .locator("tbody tr")
    .filter({ hasText: "2." })
    .getByText("Опровергнуть")
    .click();
  await expect(practice).toContainText("Опровергните g4");
  await expect(practice).not.toContainText("Qh4");
  await practice.getByLabel("Вариант 1").fill("Qh4#");
  await practice.getByLabel("Итог 1").selectOption("black");
  await button("Проверить расчёт").click();
  await expect(practice.locator(".practice-verdict")).toHaveText("Верно");
  await button("Завершить").click();
  console.log(
    "PASS automatic extraction → alternative check → cause → refutation",
  );

  await button("Из партий").click();
  await button("Расчёт").click();
  await practice
    .locator("tbody tr")
    .filter({ hasText: "2." })
    .getByText("Решить", { exact: true })
    .click();
  const fen = () =>
    board
      .locator("piece")
      .evaluateAll((els) =>
        els.map((el) => el.className + el.style.transform).sort(),
      );
  await expect(board).toBeVisible();
  const before = await fen();
  await play("g2", "g4");
  await practice.getByLabel("Вариант 1").fill("g4 Qh5");
  await practice.getByLabel("Итог 1").selectOption("black");
  await button("Проверить расчёт").click();
  await expect(practice.getByRole("alert")).toContainText("Недопустимый ход");
  expect(count()).toBe(3);
  expect(await fen()).toEqual(before);
  await practice.getByLabel("Вариант 1").fill("2.g4 Qh4#");
  await button("+ Кандидат").click();
  await practice.getByLabel("Вариант 2").fill("e2e4 g8f6");
  await practice.getByLabel("Итог 2").selectOption("equal");
  await button("Скрыть фигуры").click();
  await expect(board.locator("piece").first()).toBeHidden();
  await button("Показать фигуры").click();
  await page.setViewportSize({ width: 900, height: 700 });
  await snap("calculation-small");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(900);
  await button("Проверить расчёт").click();
  await expect(practice.locator(".practice-verdict")).toHaveText("Ошибка");
  await expect(practice.locator(".practice-variation")).toHaveCount(2);
  await button("В начало").click();
  await expect(button("В начало")).toBeDisabled();
  await button("В разбор партии").click();
  await page.getByRole("button", { name: "Заметки и теги" }).click();
  await page.getByRole("button", { name: "Дерево вариантов" }).click();
  await expect(
    page.locator(
      `[data-knowledge-node="${review.source_nodes[2].node_id}"]:visible`,
    ),
  ).toHaveAttribute("aria-current", "step");
  await page.setViewportSize({ width: 1440, height: 960 });
  await nav("Тренировки");
  await button("‹ К тренировкам").click();
  await button("История").click();
  await expect(practice.locator(".practice-log")).toHaveCount(4);
  await practice.getByRole("button", { name: /^Повторение/ }).click();
  await expect(practice.locator("tbody tr")).toHaveCount(1);
  await button("Решить").click();
  await button("Подсказка").click();
  await expect(practice).toContainText("Подсказка:");
  await play("g2", "g4");
  await expect(practice.locator(".practice-verdict")).toHaveText("С помощью");
  const history = (await overview()).history;
  expect(history[0].report.due_ms).toBe(history[3].report.due_ms);
  expect(history[0].report.played_loss).toBeGreaterThan(10);
  console.log(
    "PASS blind calculation, legality, two candidates, source navigation, history and assisted repeat",
  );

  const doc = await native("knowledge_import", {
    request: {
      kind: "study",
      title: "Calculation fixture",
      side: "both",
      pgn: "1.f3 e5 2.g4?? Qh4# *",
    },
  });
  await nav("Знания");
  const study = page.locator(".knowledge-studio");
  await study.getByRole("button", { name: "Библиотека", exact: true }).click();
  await page
    .locator(".knowledge-studio .results button")
    .filter({ hasText: doc.title })
    .click();
  const last = doc.chapters[0].root.children[0].children[0].children[0].id;
  const target = page.locator(`[data-knowledge-node="${last}"]:visible`);
  await target.click();
  await expect(target).toHaveAttribute("aria-current", "step");
  await study.getByRole("button", { name: "Действия", exact: true }).click();
  await page
    .locator(".knowledge-studio .study-actions")
    .getByRole("button", { name: "Расчёт", exact: true })
    .click();
  await expect(practice).toContainText("Ход чёрных");
  await expect(practice).not.toContainText("Qh4");
  await practice.getByLabel("Вариант 1").fill("Qh4#");
  await practice.getByLabel("Итог 1").selectOption("black");
  await button("Проверить расчёт").click();
  await expect(practice.locator(".practice-verdict")).toHaveText("Верно");
  await expect(practice).toContainText("В документе: Qh4#");
  await button("В повторение").click();
  await expect(button("Убрать из повторения")).toBeVisible();
  await button("К источнику").click();
  await expect(target).toHaveAttribute("aria-current", "step");
  expect(
    (await overview()).items.some(
      (i) => i.source.document_id === doc.id && i.source.node_id === last,
    ),
  ).toBe(true);
  console.log(
    "PASS knowledge node → calculation → spaced repetition → knowledge node",
  );

  await nav("Разбор партий");
  const editor = page.locator(".game-review-page:visible");
  const reviewBoard = editor.locator(".knowledge-board-panel cg-board");
  await expect(node).toHaveAttribute("aria-current", "step");
  await play("e2", "e4", true, reviewBoard);
  const activeMove = editor.locator(
    '[data-knowledge-node][aria-current="step"]',
  );
  await expect(activeMove).toContainText("e4");
  const branch = await activeMove.getAttribute("data-knowledge-node");
  await editor.getByRole("button", { name: "Решить заново" }).click();
  await expect(practice).toContainText("Ход чёрных");
  await button("В повторение").click();
  await expect(button("Убрать из повторения")).toBeVisible();
  const savedBranch = (await overview()).items.find(
    (item) => item.source.node_id === branch,
  );
  expect(savedBranch.available).toBe(true);
  expect(savedBranch.source.review).toEqual({
    account_id: row.account_id,
    game_id: row.game_id,
    revision: row.source_revision,
  });
  await button("Показать ответ").click();
  await button("К источнику").click();
  await expect(activeMove).toHaveAttribute("data-knowledge-node", branch);
  await play("a7", "a6", true, reviewBoard);
  await expect(activeMove).toContainText("a6");
  await expect
    .poll(
      async () =>
        (await overview()).items.find((i) => i.source.node_id === branch)
          ?.available,
    )
    .toBe(false);
  await expect(
    native("practice_open", { source: savedBranch.source, mode: "move" }),
  ).rejects.toBeTruthy();
  expect(facts()).toEqual(original);
  expect(errors).toEqual([]);
  console.log(
    "PASS review variation → exercise → same variation, stale revision rejected, original games intact",
  );
} catch (error) {
  await snap("failure");
  console.error((await page.locator("body").innerText()).slice(-1400), errors);
  throw error;
} finally {
  db.close();
  await browser.close();
}
