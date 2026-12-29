// Large-library navigation against a disposable SQLite profile and real Tauri IPC.
import { chromium, expect } from "@playwright/test";
import { join } from "node:path";

const {
  CHESSPUSH_TEST_DATA: data,
  CHESSPUSH_TEST_CDP: cdp,
  CHESSPUSH_TEST_ARTIFACTS: artifacts,
} = process.env;
if (!data || !cdp || !artifacts)
  throw Error("Run with tools/check-isolated-native.mjs");
const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(8000);
const root = page.locator(".knowledge-studio");
const cards = root.locator(".book");
const shelf = root.locator(".shelf");
const getScroll = () => shelf.evaluate((el) => el.scrollTop);
const button = (name) => root.getByRole("button", { name, exact: true });
const search = root.getByRole("searchbox", { name: "Поиск по знаниям" });
const kind = root.getByLabel("Тип знания");
const sort = root.getByLabel("Сортировка");
const shot = (name) =>
  page.screenshot({ path: join(artifacts, `${name}.png`) });
const tab = page.getByRole("button", { name: "Знания", exact: true });
try {
  await page.setViewportSize({ width: 1440, height: 900 });
  await tab.waitFor();
  await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    if ((await invoke("study_library")).entries.length)
      throw Error("Expected an empty test profile");
    for (let i = 1; i <= 66; i++) {
      await invoke("study_save", {
        draft: {
          revision: 0,
          category: "Принцип",
          title: `План ${String(i).padStart(2, "0")}`,
          text: `Игра на ферзевом фланге. Вариант ${i}.\n\nСкрытый абзац: профилактика.`,
          chapters: [],
          tags: i % 2 ? ["структура", "манёвр"] : ["структура", "тактика"],
          colors:
            i === 1
              ? { структура: "#d9eac9", маневр: "#cfe4f8", тактика: "#f6cfca" }
              : {},
        },
      });
    }
    const pgn = ["Центр", "Развитие фигур", "Рокировка", "Контригра"]
      .map(
        (title, i) =>
          `[Event "План ${i + 1}"]\n[ChapterName "${title}"]\n[Result "*"]\n\n1.e4 c5 2.Nf3 d6 *\n\n`,
      )
      .join("");
    await invoke("knowledge_import", {
      request: {
        kind: "study",
        title: "Сицилианская защита",
        side: "both",
        pgn,
      },
    });
  });
  await tab.click();
  await expect(cards.first()).toContainText("Сицилианская защита");
  await expect(cards.first().locator(".chapter-preview button")).toHaveText([
    "Центр",
    "Развитие фигур",
    "Рокировка",
    "Ещё 1",
  ]);
  await expect(cards.nth(1).locator(".excerpt")).not.toContainText(
    "Скрытый абзац",
  );
  await expect(cards.nth(1).locator(".chip").first()).toHaveCSS(
    "background-color",
    "rgb(217, 234, 201)",
  );
  await expect(cards.first().locator(".cover")).toBeVisible();
  await shot("library-light");
  for (const [width, height] of [
    [1366, 768],
    [900, 740],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        root.evaluate((el) =>
          [
            el,
            ...el.querySelectorAll(
              ".bookcase,.book-filters,.book-grid,.book,.reader-paper",
            ),
          ].every((e) => e.scrollWidth <= e.clientWidth + 1),
        ),
      )
      .toBe(true);
    await expect
      .poll(() => cards.evaluateAll(([a, b]) => a.offsetTop === b.offsetTop))
      .toBe(width >= 776);
    await shot(`library-${width}`);
    await button("Развитие фигур").click();
    await expect(root.locator(".diagram cg-board")).toBeVisible();
    if (width < 776)
      await root
        .locator(".compact-top")
        .getByText("Сицилианская защита")
        .click();
    await expect(root.locator(".chapter-row[data-current=true]")).toContainText(
      "Развитие фигур",
    );
    await shot(`reader-${width}`);
    if (width < 776) await button("К доске").click();
    await button("Назад").click();
    await expect(cards.first()).toBeVisible();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await shot("library-dark");
  await root
    .locator(".book .chip")
    .filter({ hasText: "манёвр" })
    .first()
    .click();
  await expect(cards).toHaveCount(33);
  await button("Теги").click();
  await root.getByRole("checkbox", { name: /тактика/ }).check();
  await expect(button("Применить · 0")).toBeVisible();
  await button("Любой из них").click();
  await button("Применить · 66").click();
  await kind.selectOption("Принцип");
  await sort.selectOption("title");
  await search.fill("НЕСУЩЕСТВУЮЩИЙ");
  await expect(root.getByText("Ничего не найдено")).toBeVisible();
  await search.fill("профилактика");
  await expect(cards.first()).toContainText("План 01");
  await expect(cards).toHaveCount(60);
  await shelf.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(cards).toHaveCount(66);
  await shelf.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const top = await getScroll();
  expect(top).toBeGreaterThan(300);
  // The cover and empty space are part of the full card target.
  await cards.last().click({ position: { x: 12, y: 12 } });
  await expect(root.locator("h1")).toHaveText("План 66");
  await expect(root.locator(".prose")).toContainText("Скрытый абзац");
  await button("Назад").click();
  await expect(cards).toHaveCount(66);
  await expect.poll(getScroll).toBe(top);
  await expect(button("План 66")).toBeFocused();
  await expect(kind).toHaveValue("Принцип");
  await expect(sort).toHaveValue("title");
  await expect(search).toHaveValue("профилактика");
  await expect(root.locator(".chosen-filters .chip")).toHaveCount(2);
  await button("План 66").click();
  await button("тактика").click();
  await expect(cards).toHaveCount(33);
  await expect(search).toHaveValue("");
  await button("Сбросить фильтры").click();
  await button("Ещё 1").click();
  await expect(root.locator(".chapter-row")).toHaveCount(4);
  await expect(root.locator(".chapter-row[data-current=true]")).toContainText(
    "Развитие фигур",
  );
  await root.getByLabel("Комментарий к позиции").fill("Сохранено при возврате");
  await button("Назад").click();
  await search.fill("при возврате");
  await expect(cards).toHaveCount(1);
  await button("Сицилианская защита").click();
  await expect(root.getByLabel("Комментарий к позиции")).toHaveValue(
    "Сохранено при возврате",
  );
  await tab.click();
  await expect(cards).toHaveCount(1);
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("План 27");
  await search.press("Enter");
  await expect(root.locator("h1")).toHaveText("План 27");
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await expect(cards).toHaveCount(1);
  await expect(search).toBeFocused();
  expect(errors).toEqual([]);
  console.log(
    `PASS native library navigation, tags, search, overflow, pagination, autosave; artifacts: ${artifacts}`,
  );
} catch (error) {
  await shot("library-failure");
  throw error;
} finally {
  await browser.close();
}
