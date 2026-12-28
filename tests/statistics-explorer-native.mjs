// Real WebView, Rust projection and SQLite. The runner owns the disposable profile.
import { chromium, expect as baseExpect } from "@playwright/test";
import { readdir } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
const expect = baseExpect.configure({ timeout: 12000 });
const data = process.env.CHESSPUSH_TEST_DATA;
if (!data || !resolve(data).startsWith(resolve(".qa") + sep))
  throw Error("Run tools/check-game-graph-native.mjs");
const browser = await chromium.connectOverCDP(process.env.CHESSPUSH_CDP);
const p = browser.contexts()[0].pages()[0];
p.setDefaultTimeout(12000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("request", (req) => {
  if (
    req.resourceType() === "image" &&
    /^https?:/.test(req.url()) &&
    !req.url().startsWith("http://tauri.localhost/")
  )
    errors.push(req.url());
});
const btn = (name, root = p) => root.getByRole("button", { name, exact: true });
const tab = (name) => p.getByRole("tab", { name, exact: true });
const shot = (name) =>
  p.screenshot({ path: join(data, name + ".png"), fullPage: true });
const graph = p.locator(".game-graph");
const settled = async (line) => {
  await expect(graph).toHaveAttribute("data-projection-line", line);
  await expect(graph).toHaveAttribute("aria-busy", "false");
};
async function fits() {
  await p.evaluate(() => document.fonts.ready);
  const overflow = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        ".opening-explorer,.graph-workspace,.graph-board,.graph-branches,.graph-scroll,.opening-scroll,.simple-statistics-toolbar,.appearance-list",
      ),
    ]
      .filter(
        (el) =>
          el.scrollWidth > el.clientWidth + 1 ||
          (el === document.documentElement &&
            el.scrollHeight > innerHeight + 1),
      )
      .map((el) => [
        el.className,
        el.scrollWidth,
        el.clientWidth,
        el.scrollHeight,
        innerHeight,
      ]),
  );
  expect(overflow).toEqual([]);
}
async function move(a, b, drag = false) {
  const box = await graph.locator("cg-board").boundingBox();
  const point = (s) => [
    box.x + ((s.charCodeAt(0) - 96.5) * box.width) / 8,
    box.y + ((8.5 - Number(s[1])) * box.height) / 8,
  ];
  if (drag) {
    await p.mouse.move(...point(a));
    await p.mouse.down();
    await p.mouse.move(...point(b), { steps: 12 });
    await p.mouse.up();
  } else {
    await p.mouse.click(...point(a));
    await p.mouse.click(...point(b));
  }
}
try {
  console.log(data);
  await p.setViewportSize({ width: 1440, height: 960 });
  await btn("Статистика", p.locator(".app-header")).click();
  const root = p.locator("html");
  if (process.env.CHESSPUSH_GRAPH_PHASE === "persist") {
    await expect(root).toHaveAttribute("data-pieces", "merida");
    await expect(root).toHaveAttribute("data-board", "wood.jpg");
    await tab("Граф партий").click();
    await settled("e2e4 e7e5");
    await expect(graph.locator("cg-board piece.white.king")).toHaveCSS(
      "background-image",
      /merida\/wK\.svg/,
    );
    await expect(graph.locator("cg-board")).toHaveCSS(
      "background-image",
      /wood\.jpg/,
    );
    await shot("persisted");
    await btn("Настройки", p.locator(".app-header")).click();
    await tab("Внешний вид").click();
    await btn("Мои фигуры").click();
    await btn("Доска", p.locator(".appearance")).click();
    await btn("Моя доска").click();
    await btn("Закрыть настройки").click();
    await expect(graph.locator("cg-board piece.black.king")).toHaveCSS(
      "background-image",
      /data:image\/png;base64,/,
    );
    await expect(graph.locator("cg-board")).toHaveCSS(
      "background-image",
      /data:image\/png;base64,/,
    );
    console.log(
      "PASS: built-in and imported images, board and path after restart",
    );
  } else {
    await tab("Дебюты").click();
    const total = p.locator(".opening-tables header b");
    await expect(total).toHaveText("58");
    await shot("openings");
    const stats = p.locator(".simple-statistics");
    const search = stats.getByLabel("Поиск дебютов");
    await stats.getByLabel("Контроль", { exact: true }).selectOption("blitz");
    await expect(total).toHaveText("1");
    await stats.getByLabel("Контроль", { exact: true }).selectOption("");
    await stats.getByLabel("Период").selectOption("7");
    await expect(total).toHaveText("7");
    await stats.getByLabel("Период").selectOption("0");
    await expect(total).toHaveText("58");
    await btn("Чёрными", p.locator(".simple-statistics-side")).click();
    await expect(total).toHaveText("1");
    await expect(p.locator(".opening-preview")).toHaveAttribute(
      "data-color",
      "black",
    );
    await btn("Оба цвета").click();
    for (const term of ["Каро", "B12", "e4 c6 d4"]) {
      await search.fill(term);
      await expect(total).toHaveText("53");
    }
    await p.setViewportSize({ width: 900, height: 700 });
    await shot("openings-small");
    await fits();
    await btn("Открыть граф партий").click();
    await settled("e2e4 c7c6 d2d4 d7d5 e4e5");
    await expect(graph.locator(".branch-current")).toContainText("Партий: 53");
    const rows = graph.locator(".graph-evidence-list tbody tr");
    await expect(rows).toHaveCount(50);
    await btn("Следующие партии").click();
    await expect(rows).toHaveCount(3);
    await btn("Предыдущие партии").click();
    await expect(rows).toHaveCount(50);
    await p.getByLabel("Дебют графа").selectOption("");
    await settled("");
    await expect(graph.locator(".branch-current")).toContainText("Партий: 57");
    const paths = graph.getByLabel("Все пути");
    await paths.check();
    await expect(graph.locator(".graph-evidence h3")).toHaveText(
      "Посещения · 59",
    );
    await expect(graph.locator(".branch-current")).toContainText("Партий: 57");
    await expect(rows.filter({ hasText: "2…Ng8" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "4…Ng8" })).toHaveCount(1);
    await paths.uncheck();
    await expect(graph.locator(".graph-evidence h3")).toHaveText(
      "Партии в позиции · 57",
    );
    await p.mouse.move(0, 0);
    await expect(graph.locator("piece.anim")).toHaveCount(0);
    await shot("graph-small");
    await fits();
    await move("e2", "e4");
    await settled("e2e4");
    await move("e7", "e5", true);
    await settled("e2e4 e7e5");
    await btn("Назад по ветви").click();
    await settled("e2e4");
    await btn("Вперёд по ветви").click();
    await settled("e2e4 e7e5");
    await btn("Настройки", p.locator(".app-header")).click();
    await tab("Внешний вид").click();
    const gallery = p.locator(".appearance-list");
    await expect(gallery.locator("img")).toHaveCount(96);
    for (let i = 0; i < 2; i++) {
      await gallery.evaluate((e) =>
        Promise.all([...e.querySelectorAll("img")].map((img) => img.decode())),
      );
      await btn("Показать чёрные фигуры").click();
    }
    await shot("pieces");
    await fits();
    const input = p.locator(".appearance input[type=file]");
    const folder = "public/lichess/piece/cburnett";
    await input.setInputFiles(
      (await readdir(folder)).map((f) => join(folder, f)),
    );
    await expect(root).toHaveAttribute("data-pieces", "custom");
    await p.getByLabel("Фильтр оформления").fill("meri");
    await expect(gallery.locator("button")).toHaveCount(1);
    await btn("Merida").click();
    await btn("Доска", p.locator(".appearance")).click();
    await expect(gallery.locator("button")).toHaveCount(24);
    const decoded = await gallery.evaluate(async (element) => {
      const urls = Array.from(
        element.querySelectorAll("button span"),
        (s) =>
          getComputedStyle(s).backgroundImage.match(/^url\("(.+)"\)$/)?.[1],
      ).filter(Boolean);
      await Promise.all(
        urls.map(async (url) => {
          const img = new Image();
          img.src = url;
          await img.decode();
        }),
      );
      return urls.length;
    });
    expect(decoded).toBe(23);
    const swatches = await gallery.locator("button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return Math.abs(width - height) < 1;
      }),
    );
    expect(swatches.every(Boolean)).toBe(true);
    await input.setInputFiles("public/lichess/board/blue.png");
    await expect(root).toHaveAttribute("data-board", "custom");
    await btn("Дерево").click();
    await p.getByLabel("Тема", { exact: true }).selectOption("dark");
    await shot("boards");
    await btn("Закрыть настройки").click();
    await p.setViewportSize({ width: 1440, height: 960 });
    await shot("graph-dark");
    await fits();
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await expect(p.locator(".review-ui .workspace cg-board")).toBeVisible();
    await expect(
      p.locator(".review-ui .notation [aria-current]"),
    ).toHaveAttribute("data-ply", "2");
    await shot("review");
    console.log(
      "PASS: filters, factual paths, evidence, pagination, click/drag, review, local gallery, imports",
    );
  }
  expect(errors).toEqual([]);
} catch (e) {
  await shot("failure");
  console.error(data, errors);
  throw e;
} finally {
  await browser.close();
}
