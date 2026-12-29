// Actual application, Rust commands, SQLite persistence and Chessground input.
// Only OS file-dialog responses are supplied by the test.
import { chromium, expect as baseExpect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
const expect = baseExpect.configure({ timeout: 15_000 });

if (!process.env.CHESSPUSH_TEST_DATA || !process.env.CHESSPUSH_TEST_CDP)
  throw new Error(
    "Run tools/check-knowledge-native.mjs with an isolated profile",
  );
const artifacts = resolve(process.env.CHESSPUSH_TEST_ARTIFACTS);
const enginePath = process.env.CHESSPUSH_STOCKFISH;
if (!enginePath)
  throw Error("Set CHESSPUSH_STOCKFISH to the local Stockfish executable");
await mkdir(artifacts, { recursive: true });
const browser = await chromium.connectOverCDP(process.env.CHESSPUSH_TEST_CDP);
const page = browser.contexts()[0].pages()[0];
page.setDefaultTimeout(7500);
await page.setViewportSize({ width: 1440, height: 960 });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.waitForFunction(
  () =>
    window.__TAURI_INTERNALS__?.invoke && document.querySelector(".app-header"),
);
async function native(command, args = {}) {
  return page.evaluate(
    ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
    { command, args },
  );
}
async function summaries() {
  return native("knowledge_list");
}
async function load(id) {
  return native("knowledge_load", { documentId: id, revision: null });
}
async function saved() {
  await expect(root.locator("dialog[open]")).toHaveCount(0);
  await expect(root.locator(".study-page")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(root.locator(".notice")).toHaveCount(0);
}
async function save() {
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await saved();
}
async function dialogResponse(command, result) {
  await page.evaluate(
    ({ command, result }) => {
      window.__knowledgeDialogTrace ??= [];
      const original = window.fetch.bind(window);
      window.fetch = (input, options) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        window.__knowledgeDialogTrace.push({
          transport: "fetch",
          command: decodeURIComponent(url.pathname.slice(1)),
        });
        if (
          url.hostname === "ipc.localhost" &&
          decodeURIComponent(url.pathname.slice(1)) === command
        )
          return Promise.resolve(
            new Response(JSON.stringify(result), {
              headers: {
                "Content-Type": "application/json",
                "Tauri-Response": "ok",
              },
            }),
          );
        return original(input, options);
      };
      // WebView2 can switch Tauri IPC to postMessage after a protocol failure.
      // Supply the same OS-dialog response on that transport as well.
      const webview = window.chrome?.webview;
      if (webview) {
        const originalPost = webview.postMessage.bind(webview);
        webview.postMessage = (payload) => {
          let message;
          try {
            message =
              typeof payload === "string" ? JSON.parse(payload) : payload;
          } catch {}
          window.__knowledgeDialogTrace.push({
            transport: "postMessage",
            command: message?.cmd ?? "unknown",
          });
          if (message?.cmd === command) {
            queueMicrotask(() =>
              window.__TAURI_INTERNALS__.runCallback(message.callback, result),
            );
            return;
          }
          return originalPost(payload);
        };
      }
    },
    { command, result },
  );
}
const fen = "rnbqkbnr/pp2pppp/2p5/3pP3/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 0 3";
const root = page.locator(".knowledge-studio");
const cards = root.locator(".open-book");
const search = root.getByRole("searchbox", { name: "Поиск по знаниям" });
const type = root.getByRole("combobox", { name: "Тип знания" });
const order = root.getByRole("combobox", { name: "Сортировка" });
const btn = (name) => root.getByRole("button", { name, exact: true });
const click = (name) => btn(name).click();
const boxNamed = (name) => root.getByRole("textbox", { name, exact: true });
const tag = boxNamed("Новый тег");
async function addFen(title, fen) {
  await click("Добавить новую главу");
  await root
    .locator("dialog")
    .getByRole("textbox", { name: "Название главы" })
    .fill(title);
  await boxNamed("Начальная FEN").fill(fen);
  await click("Добавить");
  await expect(
    root.getByRole("dialog", { name: "Добавить главу" }),
  ).toHaveCount(0);
}
async function checkFen(value) {
  await click("FEN и PGN");
  await expect(boxNamed("FEN")).toHaveValue(value);
  await page.keyboard.press("Escape");
}
try {
  await page.getByRole("button", { name: "Знания", exact: true }).click();
  await expect(page.getByText("Знаний нет", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Создать знание", exact: true })
    .click();
  await boxNamed("Название").fill("Пешечная цепь");
  await root
    .getByRole("combobox", { name: "Тип", exact: true })
    .selectOption("Позиция");
  await addFen("План", fen);
  await expect(boxNamed("Название")).toHaveValue("Пешечная цепь");
  await expect(boxNamed("FEN главы")).toHaveValue(fen);
  await click("Создать");
  await saved();
  await checkFen(fen);
  await expect(
    root.getByRole("button", { name: /Карточк|^Доска$|Повторить это знание/i }),
  ).toHaveCount(0);
  const position = (await summaries()).find(
    (item) => item.title === "Пешечная цепь",
  );
  expect(position.kind).toBe("study");
  expect(position.classification).toBe("position");
  await expect(root.locator(".analysis-history")).toHaveCount(0);
  const firstVersion = await load(position.id);
  const firstChapter = firstVersion.chapters[0];
  await page.evaluate(
    ({ id, chapter }) => {
      localStorage.setItem(
        `chesspush.knowledge.draft.${id}`,
        JSON.stringify({
          chapterId: chapter.id,
          nodeId: chapter.root.id,
          title: "Старый черновик",
          chapterTitle: chapter.title,
          comments: "План из версии 1.3",
          nags: "",
          shapes: chapter.root.shapes,
        }),
      );
      localStorage.setItem(
        `chesspush.knowledge.orphan.${id}`,
        "Удалённый вариант",
      );
    },
    { id: position.id, chapter: firstChapter },
  );
  await click("Изменить знание");
  await click("Восстановить");
  await expect(boxNamed("Название")).toHaveValue("Старый черновик");
  await root
    .locator("summary")
    .filter({ hasText: "Черновик другой версии" })
    .click();
  await expect(boxNamed("Сохранённый черновик")).toHaveValue(
    "Удалённый вариант",
  );
  await click("Отмена");
  expect(await load(position.id)).toEqual(firstVersion);
  await boxNamed("Комментарий к позиции").fill("Нет закрывающей скобки {");
  await expect(root.locator(".notice")).toContainText("скобки PGN");
  expect(await load(position.id)).toEqual(firstVersion);
  await boxNamed("Комментарий к позиции").fill("Исправление");
  await saved();
  expect((await load(position.id)).chapters[0].root.comments).toEqual([
    "Исправление",
  ]);
  const square = async (name) => {
    const b = await root.locator("cg-board").boundingBox();
    return [
      b.x + ((name.charCodeAt(0) - 96.5) * b.width) / 8,
      b.y + ((8.5 - Number(name[1])) * b.height) / 8,
    ];
  };
  for (const name of ["c3", "d4", "d4"]) {
    const [x, y] = await square(name);
    await page.mouse.click(x, y, { button: "right", delay: 65 });
  }
  await expect
    .poll(async () => (await load(position.id)).chapters[0].root.shapes)
    .toEqual([{ orig: "c3", brush: "green" }]);
  await expect(root.locator(".root-only [data-brush=green]")).toBeVisible();
  // An absent engine cannot silently run a bundled fallback or save annotations.
  await click("Разметить");
  await expect(root.locator(".engine [role=alert]")).toContainText("Настройки");
  expect(
    (await load(position.id)).chapters[0].root.comments.join(" "),
  ).not.toContain("[%eval");
  await click("Настроить движок");
  const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
  await settings.getByLabel("Путь к Stockfish").fill(enginePath);
  await settings.getByRole("button", { name: "Проверить движок" }).click();
  // The unoptimized native build hashes the entire executable before each probe.
  await expect(settings.getByRole("status")).toContainText("Движок готов", {
    timeout: 45000,
  });
  expect(await native("statistics_engine_identity")).toBeNull();
  await settings.getByRole("button", { name: "Сохранить движок" }).click();
  await expect(settings.getByRole("status")).toContainText(
    "Настройки сохранены",
    { timeout: 45000 },
  );
  await settings.getByRole("button", { name: "Закрыть настройки" }).click();
  const identity = await native("statistics_engine_identity");
  await expect(root.locator(".ceval-name")).toContainText(identity.name);
  expect((await native("statistics_engine_config")).path).toBe(enginePath);
  await click("Разметить");
  await expect(root.locator(".ceval-score")).not.toHaveText("—", {
    timeout: 30000,
  });
  await expect
    .poll(async () =>
      (await load(position.id)).chapters[0].root.comments.join(" "),
    )
    .toContain("[%eval");
  await expect(root.locator(".analysis-history")).toHaveCount(0);
  await click("Изменить знание");
  await tag.fill("Структура");
  await tag.press("Enter");
  await save();
  await page
    .getByRole("textbox", { name: "Комментарий к позиции" })
    .fill("Цепь d4–e5. План: c3, Nf3 и Be2.");
  await click("Изменить знание");
  await click("Удалить тег Структура");
  await save();
  await expect(boxNamed("Комментарий к позиции")).toHaveValue(
    "Цепь d4–e5. План: c3, Nf3 и Be2.",
  );
  await click("Изменить знание");
  await tag.fill("стру");
  await click("Структура");
  await click("Цвет тега Структура");
  await click("#cfe4f8");
  await click("Готово");
  await save();
  expect((await load(position.id)).metadata.tags).toEqual(["Структура"]);
  await page.screenshot({
    path: join(artifacts, "knowledge-position-light.png"),
    fullPage: true,
  });

  await click("Действия");
  await dialogResponse("plugin:dialog|open", [
    resolve("tests/fixtures/knowledge-study.pgn"),
  ]);
  await page.getByRole("button", { name: "Добавить PGN", exact: true }).click();
  await saved();
  let theory = (await summaries()).find((item) => item.id !== position.id);
  expect(theory.classification).toBe("theory");
  expect(theory.chapters).toBe(2);
  await click("Изменить знание");
  await tag.fill("Стр");
  await click("Структура");
  await save();
  await click("Добавить связь");
  await root.getByRole("searchbox", { name: "Поиск связей" }).fill("цепь");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await saved();
  await expect(btn("Пешечная цепь")).toBeVisible();
  await click("Заголовки PGN");
  await boxNamed("Event").fill("Каро-Канн: планы");
  await click("Комментарий");
  await addFen("Ключевая позиция", fen);
  await saved();
  let document = await load(theory.id);
  expect(document.chapters).toHaveLength(3);
  const added = document.chapters.find(
    (chapter) => chapter.title === "Ключевая позиция",
  );
  await click("Настройки главы: Ключевая позиция");
  await root.getByLabel("Номер главы").selectOption({ label: "2" });
  await save();
  document = await load(theory.id);
  expect(document.chapters[1].id).toBe(added.id);
  // A legal alternate move created by real Chessground drag changes a position
  // chapter into a line without replacing the imported tree or its IDs.
  const board = root.locator("cg-board");
  const box = await board.boundingBox();
  const point = (square) => ({
    x: box.x + ((square.charCodeAt(0) - 97 + 0.5) * box.width) / 8,
    y: box.y + ((8 - Number(square[1]) + 0.5) * box.height) / 8,
  });
  const from = point("g8"),
    to = point("h6");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect(root.locator(".san[aria-current]")).toHaveAttribute(
    "aria-label",
    "3… Nh6",
  );
  const activeMove = root.locator(".san[aria-current]");
  await expect(activeMove.locator(".fig-N.black")).toBeVisible();
  await expect(activeMove.locator(".move-face")).toHaveText("h6");
  const arrowTo = point("f5"),
    circle = point("e5");
  await page.mouse.move(to.x, to.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(arrowTo.x, arrowTo.y, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await page.mouse.move(circle.x, circle.y);
  await page.mouse.down({ button: "right" });
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.mouse.up({ button: "right" });
  await expect(activeMove.locator("[data-brush]")).toHaveCount(1);
  await expect(activeMove.locator(".shape-mark")).toHaveAttribute(
    "title",
    "Зелёная стрелка h6 → f5\nЗелёный кружок e5",
  );
  await page
    .getByRole("textbox", { name: "Комментарий к позиции" })
    .fill("Альтернативное развитие коня.");
  await click("Знаки хода");
  await click("Интересный ход");
  await expect(activeMove.locator(".move-nag")).toHaveText("!?");
  await click("Меню ходов");
  await click("Открывать главу с этой позиции");
  await saved();
  document = await load(theory.id);
  const moved = document.chapters.find((chapter) => chapter.id === added.id)
    .root.children[0];
  expect(moved.uci).toBe("g8h6");
  expect(document.metadata.focus[added.id]).toBe(moved.id);
  expect(moved.comments.join(" ")).toContain("Альтернативное");
  expect(moved.nags).toContain(5);
  expect(moved.shapes).toHaveLength(2);
  // Import's variations, comments, glyphs, shapes and edited headers survive.
  const source = document.chapters.find(
    (chapter) => chapter.title === "Advance",
  );
  expect(source.headers.Event).toBe("Каро-Канн: планы");
  const e5 =
    source.root.children[0].children[0].children[0].children[0].children[0];
  expect(e5.children.map((node) => node.uci)).toEqual(["c8f5", "c6c5"]);
  expect(e5.shapes).toHaveLength(2);
  await click("FEN и PGN");
  await click("PGN главы");
  await expect(boxNamed("PGN")).toHaveValue(/Альтернативное/);
  expect(await boxNamed("PGN").inputValue()).not.toContain("Advance");
  const chapterFile = join(artifacts, "exported-chapter.pgn");
  await dialogResponse("plugin:dialog|save", chapterFile);
  const singleChapter = await boxNamed("PGN").inputValue();
  await click("Сохранить PGN");
  await saved();
  expect(await readFile(chapterFile, "utf8")).toEqual(singleChapter);
  await click("FEN и PGN");
  await click("PGN всех глав");
  await expect(boxNamed("PGN")).toHaveValue(/Advance/);
  await page.keyboard.press("Escape");
  await click("Действия");
  const output = join(artifacts, "exported-knowledge.pgn");
  await dialogResponse("plugin:dialog|save", output);
  await page.getByRole("button", { name: "Экспорт PGN", exact: true }).click();
  await expect
    .poll(async () => readFile(output, "utf8").catch(() => ""))
    .toContain("Каро-Канн: планы");
  const exported = await readFile(output, "utf8");
  expect(exported).toContain("ChessPushTags");
  expect(exported).toContain("[%cal Ge5e6]");
  expect(exported).toContain("$5");
  const roundtrip = await native("knowledge_import", {
    request: { title: "Roundtrip", side: "both", kind: "study", pgn: exported },
  });
  expect(roundtrip.chapters).toHaveLength(3);
  expect(roundtrip.metadata.tags).toEqual(["Структура"]);
  await native("knowledge_delete_study", {
    documentId: roundtrip.id,
    expectedRevision: roundtrip.revision,
  });
  await root.locator(".chapters button").filter({ hasText: "Advance" }).click();
  await click("3. e5");
  await expect(root.locator(".variation")).toContainText("c5");
  await click("Настройки движка");
  await expect(root.getByRole("dialog", { name: identity.name })).toBeVisible();
  await root.getByLabel("Глубина", { exact: true }).selectOption("6");
  await click("Готово");
  const fish = root.getByRole("switch", { name: "Stockfish" });
  const blue = root.locator('.cg-shapes g[cgHash*=",paleBlue"] line');
  await fish.click();
  await expect(blue).toHaveCount(1, { timeout: 30000 });
  await expect(root.locator(".ceval-name")).toContainText("Глубина 6");
  await expect(root.locator(".engine-lines,.pv")).toHaveCount(0);
  expect((await load(theory.id)).revision).toBe(document.revision);
  await fish.click();
  await expect(blue).toHaveCount(0);
  await click("Разметить");
  await expect(btn("Размечено")).toBeVisible({ timeout: 60000 });
  await expect
    .poll(async () =>
      (await load(theory.id)).chapters[0].root.comments.join(" "),
    )
    .toContain("[%eval");
  await click("Анализ");
  await expect(root.locator(".chart-paper")).toBeVisible();
  await saved();
  const marked = await load(theory.id);
  function allPositions(node) {
    return [node, ...node.children.flatMap(allPositions)];
  }
  expect(
    allPositions(marked.chapters[0].root).every((n) =>
      n.comments.some((c) => c.includes("[%eval")),
    ),
  ).toBe(true);
  expect(marked.chapters[1].root.comments).toEqual([]);
  await expect(root.locator(".san[aria-current] .shape-mark")).toHaveAttribute(
    "aria-label",
    "Стрелки: 1 · Кружки: 1",
  );
  const width = (await board.boundingBox()).width;
  const chart = root.locator(".chart-paper");
  const height = (await chart.boundingBox()).height;
  await click("Развернуть график");
  expect((await chart.boundingBox()).height).toBeGreaterThan(height);
  await click("Уменьшить график");
  await checkFen(e5.fen);
  await click("Скрыть анализ");
  await expect(root.locator(".chart-paper")).toHaveCount(0);
  expect((await board.boundingBox()).width).toBeGreaterThan(width);
  await click("Показать анализ");
  await click("Меню ходов");
  await root
    .getByRole("dialog")
    .getByRole("button", { name: "Скрыть анализ" })
    .click();
  await expect(
    root.locator(".engine,.gauge,.score,.analysis-history"),
  ).toHaveCount(0);
  await click("Показать анализ");
  await page.screenshot({
    path: join(artifacts, "knowledge-study-light.png"),
    fullPage: true,
  });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await expect(root.locator(".analysis-history")).toHaveCSS(
    "--tint",
    "#353330",
  );
  await page.screenshot({
    path: join(artifacts, "knowledge-study-dark.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 900, height: 700 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight,
      ),
    )
    .toBe(true);
  await page.screenshot({
    path: join(artifacts, "knowledge-study-900.png"),
    fullPage: true,
  });
  for (const [width, height] of [
    [900, 700],
    [1024, 768],
    [1280, 720],
    [1366, 768],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    for (const name of ["Развернуть график", "Уменьшить график"]) {
      await click(name);
      const overflow = await root.evaluate((el) =>
        [
          ...el.querySelectorAll(
            ".rail, .diagram .board-frame, .diagram .gauge, .engine header, .sheet, .move-nav, .study-tools, .analysis-history, .chart-paper",
          ),
        ]
          .filter((part) => {
            const b = part.getBoundingClientRect();
            return (
              b.left < -1 ||
              b.top < 0 ||
              b.right > innerWidth + 1 ||
              b.bottom > innerHeight + 1 ||
              part.scrollWidth > part.clientWidth + 1
            );
          })
          .map((part) => part.className),
      );
      expect(overflow, `${width}×${height} ${name}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  // Leave the chapter while an evaluation is pending. The position and artwork
  // must be committed to the original document, including the partial batch.
  await root
    .locator(".chapters button")
    .filter({ hasText: "Queen pawn" })
    .click();
  await click("Разметить");
  await expect(btn("Изменить знание")).toBeDisabled();
  await page.mouse.click(...(await square("c4")), {
    button: "right",
    delay: 65,
  });
  await expect(root.locator(".ceval-score")).not.toHaveText("—", {
    timeout: 30000,
  });
  await click("Пешечная цепь");
  await expect(root.locator(".book-heading h1")).toHaveText("Пешечная цепь");
  await checkFen(fen);
  await expect
    .poll(async () => {
      const node = (await load(theory.id)).chapters[2].root;
      return [node.shapes, node.comments.join(" ").includes("[%eval")];
    })
    .toEqual([[{ orig: "c4", brush: "green" }], true]);
  expect((await load(position.id)).chapters[0].root.shapes).toEqual([
    { orig: "c3", brush: "green" },
  ]);
  await click("Назад");
  await expect(root.locator(".study")).toHaveAttribute(
    "data-node",
    document.chapters[2].root.id,
  );
  await root.locator(".chapters button").filter({ hasText: "Advance" }).click();
  await expect(root.locator(".san[aria-current]")).toHaveAttribute(
    "aria-label",
    "3. e5",
  );
  await click("Назад");
  await expect(root.locator(".diagram")).toHaveCount(0);
  await expect(cards).toHaveCount(2);
  await expect(root.locator(".book .chip").first()).toHaveCSS(
    "background-color",
    "rgb(207, 228, 248)",
  );
  await root.locator(".book .chip").first().click();
  await expect(btn("Снять фильтр: Структура")).toBeVisible();
  await type.selectOption("Позиция");
  await expect(cards).toHaveText(["Пешечная цепь"]);
  await search.fill("Структура");
  await order.selectOption("chapters");
  await type.selectOption("");
  await expect(cards).toHaveText([theory.title, "Пешечная цепь"]);
  await root
    .locator(".chapter-preview button")
    .filter({ hasText: "Ключевая позиция" })
    .click();
  await expect(root.locator(".diagram")).toHaveAttribute("data-node", moved.id);
  await click("Назад");
  await expect(search).toHaveValue("Структура");
  await expect(order).toHaveValue("chapters");
  await expect(btn("Снять фильтр: Структура")).toBeVisible();
  await expect(cards).toHaveCount(2);
  await page.screenshot({
    path: join(artifacts, "knowledge-library-dark.png"),
    fullPage: true,
  });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.screenshot({
    path: join(artifacts, "knowledge-library-light.png"),
    fullPage: true,
  });
  await page.reload();
  await page.getByRole("button", { name: "Знания", exact: true }).click();
  await expect(cards).toHaveCount(2);
  await cards.filter({ hasText: theory.title }).click();
  await expect(root.locator(".reader .chip").first()).toHaveCSS(
    "background-color",
    "rgb(207, 228, 248)",
  );
  await click("Следующая глава");
  await checkFen(moved.fen);
  await expect(boxNamed("Комментарий к позиции")).toHaveValue(
    "Альтернативное развитие коня.",
  );
  await click("Начало главы");
  await click("Запись ходов");
  for (const cell of ["g8", "f6"])
    await page.mouse.click(...(await square(cell)));
  await expect(root.locator(".diagram")).toHaveAttribute(
    "data-node",
    added.root.id,
  );
  await click("Запись ходов");
  for (const cell of ["g8", "f6"])
    await page.mouse.click(...(await square(cell)));
  await expect(root.locator(".variation .san[aria-current]")).toHaveAttribute(
    "aria-label",
    "3… Nf6",
  );
  await click("Меню ходов");
  await click("Сделать главным вариантом");
  await saved();
  expect(
    (await load(theory.id)).chapters[1].root.children.map((n) => n.uci),
  ).toEqual(["g8f6", "g8h6"]);
  await click("Меню ходов");
  await click("Удалить ветвь");
  await click("Удалить");
  await saved();
  expect(
    (await load(theory.id)).chapters[1].root.children.map((n) => n.id),
  ).toEqual([moved.id]);
  await click("К исходному примеру");
  await checkFen(moved.fen);
  await click("Обзор глав");
  await expect(root.locator(".mini cg-board")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await click("Перевернуть доску");
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await search.fill("Каро-Канн: планы");
  await expect(cards).toHaveCount(1);
  await search.press("Enter");
  await expect(root.locator(".diagram")).toHaveAttribute("data-node", moved.id);
  await click("Пешечная цепь");
  await click("Назад");
  await expect(root.locator(".diagram .orientation-black")).toHaveCount(1);
  await expect(root.locator(".diagram")).toHaveAttribute("data-node", moved.id);
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("Каро-Канн: планы");
  await click("Сбросить фильтры");
  await page.keyboard.press("Escape");
  await click("Создать знание");
  await boxNamed("Название").fill("Правило");
  await boxNamed("Содержание").fill("Сначала шахи и взятия.");
  await page.reload();
  await page.getByRole("button", { name: "Знания", exact: true }).click();
  await click("Создать знание");
  await click("Восстановить");
  await expect(boxNamed("Содержание")).toHaveValue("Сначала шахи и взятия.");
  await click("Создать");
  await saved();
  await expect(root.locator("cg-board")).toHaveCount(0);
  await expect(root.locator(".prose")).toContainText("Сначала шахи");
  await addFen("Тестовая глава", fen);
  await saved();
  await click("Настройки главы: Тестовая глава");
  await click("Удалить главу");
  await click("Удалить");
  await saved();
  await expect(root.locator("cg-board")).toHaveCount(0);
  await expect(root.locator(".prose")).toContainText("Сначала шахи");
  await click("Назад");
  await expect(root.locator(".excerpt")).toHaveText("Сначала шахи и взятия.");
  await click("Теги");
  await root.getByRole("checkbox", { name: /Без тегов/ }).check();
  await click("Применить · 1");
  await expect(cards).toHaveText(["Правило"]);
  await click("Сбросить фильтры");
  await search.fill("взятия");
  await expect(cards).toHaveText(["Правило"]);
  await click("Сбросить фильтры");
  await cards.filter({ hasText: theory.title }).click();
  await click("Пешечная цепь");
  await expect(root.locator(".jump")).toHaveText(theory.title);
  await click(`Удалить связь: ${theory.title}`);
  await saved();
  await expect(root.locator(".jump")).toHaveCount(0);
  const unlinked = await native("study_library");
  expect(unlinked.entries.find((n) => n.id === theory.id).related).toEqual([]);
  expect(unlinked.entries.find((n) => n.id === position.id).related).toEqual(
    [],
  );
  expect(await native("knowledge_tag_suggestions", { query: "сТр" })).toEqual([
    "Структура",
  ]);
  await click("Действия");
  await click("Удалить знание");
  await page
    .getByRole("dialog", { name: "Удалить знание?" })
    .getByRole("button", { name: "Удалить", exact: true })
    .click();
  await expect(cards).toHaveCount(2);
  await expect(root.locator(".shelf")).not.toContainText("Пешечная цепь");
  expect(await native("knowledge_tag_suggestions", { query: "Стр" })).toEqual([
    "Структура",
  ]);
  expect(errors).toEqual([]);
  await writeFile(
    join(artifacts, "knowledge-results.json"),
    JSON.stringify(
      {
        pass: true,
        checks: [
          "native create and position classification",
          "persistent case-insensitive tag history after removal/reload/delete",
          "PGN file import",
          "chapters and reorder",
          "real board drag",
          "headers/comments/NAG/shapes/RAV roundtrip",
          "native file export",
          "study cards, chapter links, combined filters, sorting, shortcuts and delete",
          "light/dark and 900px layout",
          "offline Stockfish arrows, persistent chapter analysis, chart visibility",
          "chart resizing and concurrent drawing, engine marking and linked navigation",
          "legacy drafts, detached comments and cancellation without writes",
          "text-only study, chapter focus, colors and bidirectional links",
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log(`PASS knowledge native integration; artifacts: ${artifacts}`);
} catch (error) {
  await writeFile(
    join(artifacts, "dialog-trace.json"),
    JSON.stringify(
      await page.evaluate(() => window.__knowledgeDialogTrace ?? []),
    ),
  );
  await page
    .screenshot({
      path: join(artifacts, "knowledge-failure.png"),
      fullPage: true,
    })
    .catch(() => {});
  await writeFile(
    join(artifacts, "knowledge-failure.txt"),
    await page
      .locator("body")
      .innerText()
      .catch(() => ""),
  );
  throw error;
} finally {
  await browser.close();
}
