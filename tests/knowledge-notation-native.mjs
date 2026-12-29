// Run with node tools/check-isolated-native.mjs tests/knowledge-notation-native.mjs
import { chromium, expect } from "@playwright/test";
import { join } from "node:path";

const {
  CHESSPUSH_TEST_DATA: data,
  CHESSPUSH_TEST_CDP: cdp,
  CHESSPUSH_TEST_ARTIFACTS: artifacts,
} = process.env;
if (!data || !cdp || !artifacts) throw Error("Expected an isolated profile");
const browser = await chromium.connectOverCDP(cdp);
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(8000);
const study = page.locator(".knowledge-studio");
const move = (san) => study.locator(`.san[aria-label="${san}"]`);
const current = study.locator(".san[aria-current]");
const click = (name) =>
  study.getByRole("button", { name, exact: true }).click();
const shot = (name) =>
  page.screenshot({ path: join(artifacts, `notation-${name}.png`) });
const pgn = `[Event "Прорыв в центре"]
[Result "1-0"]

1. e3 d5 2. d4 Nf6 3. c4 e5 4. cxd5 exd4 5. Bc4 Nxd5
6. Nc3 $6 {[%eval -1.66,8]} Nc6 7. Nf3 Bg4 {[%cal Bg4f3]} 8. Bb5 $2 Nb4
9. Bxc6+ Nxc6 {[%csl Yd4]} 10. O-O Qd7 11. exd4 {[%cal Gd4d5]} Be7
12. Re1 $6 O-O 13. d5 $1 {[%cal Gd5c6]} Bxf3
14. Qxf3 {После 14…Nd4 конь нападает на ферзя f3. [%cal Gc6d4] [%csl Rf3] [%eval 0.06,8]}
14... Nd4 {[%cal Rd4f3]} (14... Ne5 $5 {[%cal Be5f3]} 15. Qg3 Ng6)
15. Qd3 Bf6 16. Be3 Nf5 17. Ne4 Be5 18. Nc5 Qc8 19. Bg5 Bd6
20. Ne4 Be5 21. Nf6+ Kh8 22. Rxe5 gxf6 23. Bxf6+ Kg8 24. Rxf5 1-0

[Event "Превращение"]
[SetUp "1"]
[FEN "4k3/8/8/8/8/8/1p6/4K3 b - - 0 34"]

34... b1=Q+ 35. Kd2 *

[Event "Две ладьи"]
[SetUp "1"]
[FEN "4k3/8/8/8/8/8/4K3/R6R w - - 0 20"]

20. Rac1 Kf8 21. Rhf1+ *`;
try {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tab = page.getByRole("button", { name: "Знания", exact: true });
  await tab.waitFor();
  await page.evaluate(async (pgn) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    if ((await invoke("study_library")).entries.length)
      throw Error("Expected empty test database");
    await invoke("knowledge_import", {
      request: { kind: "study", title: "Нотация", side: "black", pgn },
    });
  }, pgn);
  await tab.click();
  await click("Нотация");
  await move("14. Qxf3").click();
  await expect(current.locator(".fig-Q.white")).toHaveCSS(
    "background-image",
    /cburnett\/wQ\.svg/,
  );
  await expect(current.locator(".move-face")).toHaveText("xf3");
  await expect(current.locator(".score")).toHaveText("+0,06");
  await expect(current.locator("[data-brush]")).toHaveCount(2);
  await expect(current.locator(".shape-mark")).toHaveAttribute(
    "title",
    "Зелёная стрелка c6 → d4\nКрасный кружок f3",
  );
  await expect(study.locator(".diagram .cg-shapes circle")).toHaveCount(1);
  await expect(study.locator(".diagram .cg-shapes line")).toHaveCount(1);
  await expect(move("9. Bxc6+").locator(".move-face")).toHaveText("xc6+");
  await expect(move("11. exd4").locator(".fig")).toHaveCount(0);
  await expect(move("12… O-O").locator(".move-face")).toHaveText("O-O");
  await expect(move("13. d5").locator(".move-nag")).toHaveText("!");
  await move("14… Ne5").click();
  await expect(current.locator(".fig-N.black")).toHaveCSS(
    "background-image",
    /cburnett\/bN\.svg/,
  );
  await expect(current.locator("[data-brush=blue]")).toBeVisible();
  await click("Перевернуть доску");
  await expect(current.locator(".fig-N.black")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(current).toHaveAttribute("aria-label", "15. Qg3");
  await expect(current.locator(".fig-Q.white")).toBeVisible();
  await click("Перевернуть доску");
  await move("14. Qxf3").click();
  await click("Назад");
  await click("Нотация");
  await page.mouse.move(1, 1);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (t) => (document.documentElement.dataset.theme = t),
      theme,
    );
    for (const [width, height] of [
      [1440, 900],
      [1366, 768],
      [900, 740],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(current).toBeInViewport({ ratio: 0.99 });
      const colors = await study
        .locator(".shape-mark svg")
        .evaluateAll((icons) =>
          icons.map((icon) => getComputedStyle(icon).color),
        );
      expect(new Set(colors).size).toBe(4);
      await expect(current).toHaveAttribute("aria-label", "14. Qxf3");
      expect(
        await current.evaluate((el) =>
          [...el.children].every((item) => {
            const rect = item.getBoundingClientRect();
            const cell = el.getBoundingClientRect();
            return (
              Math.abs(
                rect.top + rect.height / 2 - cell.top - cell.height / 2,
              ) < 1 && rect.right <= cell.right + 1
            );
          }),
        ),
      ).toBe(true);
      await shot(`${theme}-${width}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // Two more brushes on the same position, using Chessground's actual gestures.
  const board = study.locator(".diagram .orientation-black cg-board");
  const bounds = await board.boundingBox();
  const square = (file, rank) => ({
    x: ((8.5 - file) * bounds.width) / 8,
    y: ((rank - 0.5) * bounds.height) / 8,
  });
  const drawCircle = (position, modifiers) =>
    board.click({ button: "right", position, modifiers, delay: 75 });
  await drawCircle(square(5, 5), ["Alt"]);
  await drawCircle(square(4, 5), ["Alt", "Control"]);
  await expect(current.locator("[data-brush]")).toHaveCount(4);
  await expect(current.locator(".shape-mark")).toHaveAttribute(
    "title",
    /Синий кружок e5\nЖёлтый кружок d5/,
  );
  await click("Назад");
  await click("Нотация");
  await expect(current.locator("[data-brush]")).toHaveCount(4);
  await click("FEN и PGN");
  await click("PGN главы");
  const exported = study.getByRole("textbox", { name: "PGN", exact: true });
  await expect(exported).toHaveValue(/Qxf3/);
  for (const token of ["Gc6d4", "Rf3", "Be5", "Yd5", "Ne5 $5"])
    expect(await exported.inputValue()).toContain(token);
  await page.keyboard.press("Escape");
  await drawCircle(square(5, 5), ["Control"]);
  await expect(current.locator("[data-brush=blue]")).toHaveCount(0);
  await expect(current.locator(".shape-mark")).toHaveAttribute(
    "title",
    /Красный кружок e5/,
  );
  await click("Знаки хода");
  await click("Убрать стрелки и кружки");
  await expect(current.locator(".shape-mark")).toHaveCount(0);
  await expect(study.locator(".diagram .cg-shapes circle")).toHaveCount(0);
  await expect(move("14… Ne5").locator("[data-brush=blue]")).toBeVisible();
  await click("Следующая глава");
  await expect(move("34… b1=Q+").locator(".fig-Q.black")).toBeVisible();
  await expect(move("34… b1=Q+").locator(".move-face")).toHaveText("b1=+");
  await expect(move("35. Kd2").locator(".fig-K.white")).toBeVisible();
  await click("Следующая глава");
  await expect(move("20. Rac1").locator(".move-face")).toHaveText("ac1");
  await expect(move("21. Rhf1+").locator(".move-face")).toHaveText("hf1+");
  await expect(move("20… Kf8").locator(".fig-K.black")).toBeVisible();
  expect(errors).toEqual([]);
  console.log("PASS study notation, annotations, RAV, FEN, themes and sizes");
} catch (error) {
  await shot("failure");
  throw error;
} finally {
  await browser.close();
}
