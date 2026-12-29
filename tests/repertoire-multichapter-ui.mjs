// Real WebView2, Chessground and SQLite, in the runner's disposable profile.
import { chromium, expect as baseExpect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

const expect = baseExpect.configure({ timeout: 15_000 });
const endpoint = process.env.CHESSPUSH_TEST_CDP;
const profile = process.env.CHESSPUSH_TEST_DATA;
const artifacts = process.env.CHESSPUSH_TEST_ARTIFACTS;
if (!endpoint || !profile || !resolve(profile).startsWith(resolve(".qa") + sep))
  throw Error("Run npm run test:repertoire with an isolated profile");
const browser = await chromium.connectOverCDP(endpoint);
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(15_000);
const native = (command, args = {}) =>
  page.evaluate(
    ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
    { command, args },
  );
const viewer = page.locator(".combined-repertoire");
const select = viewer.getByRole("combobox", { name: "Глава", exact: true });
const branches = viewer.locator(".combined-branches strong");
const navigation = page.getByRole("navigation", { name: "Разделы" });

async function openRepertoire() {
  await navigation.getByRole("button", { name: "Репертуар" }).click();
  const open = page.getByRole("button", {
    name: "Открыть общий репертуар",
    exact: true,
  });
  await expect(open).toBeVisible();
  await expect(page.getByRole("button", { name: /Тренировать/ })).toHaveCount(
    0,
  );
  await open.click();
  await expect(select.locator("option")).toHaveCount(7);
  await expect(viewer.getByRole("button", { name: /Тренировать/ })).toHaveCount(
    0,
  );
}

function semantic(node) {
  return {
    uci: node.uci,
    comments: node.comments,
    starting_comments: node.starting_comments ?? [],
    nags: node.nags,
    shapes: node.shapes,
    children: node.children.map(semantic),
  };
}

try {
  await page.setViewportSize({ width: 1440, height: 960 });
  await expect(navigation).toBeVisible();
  await expect(
    navigation.getByRole("button", { name: /Тренировки/ }),
  ).toHaveCount(0);
  for (const command of [
    "practice_overview",
    "practice_open",
    "practice_change",
    "practice_submit",
    "practice_hint",
    "practice_cancel",
    "training_overview",
    "training_start",
    "training_answer",
    "training_hint",
    "training_next",
  ]) {
    const error = await native(command).then(
      () => null,
      (reason) => String(reason),
    );
    expect(error).toContain(`Command ${command} not found`);
  }
  console.log(
    "PASS Training tab and all eleven native training commands are absent",
  );

  const attach = (name) =>
    native("knowledge_attach_file", {
      path: resolve("tests/fixtures", name),
      side: "white",
    });
  const imported = await attach("repertoire-five-chapters.pgn");
  const custom = await attach("repertoire-five-chapters-fen.pgn");
  const titles = [
    "Five chapters: Queen's Gambit",
    "Five chapters: London",
    "Five chapters: Reti",
    "Five chapters: Italian",
    "Five chapters: English",
  ];
  expect(imported.chapters.map((item) => item.title)).toEqual(titles);
  expect(custom.chapters).toHaveLength(1);
  const combined = await native("knowledge_repertoire", { side: "white" });
  const sources = combined.metadata.source_chapters;
  expect(
    sources
      .filter((item) => item.document_id === imported.id)
      .map((item) => item.title),
  ).toEqual(titles);
  expect(sources).toContainEqual(
    expect.objectContaining({
      document_id: custom.id,
      initial_fen: custom.chapters[0].initial_fen,
    }),
  );
  await openRepertoire();
  for (const [i, move] of ["d4", "d4", "Nf3", "e4", "c4"].entries()) {
    await select.selectOption({ label: titles[i] });
    await expect(branches).toHaveCount(1);
    await expect(branches).toContainText(move);
  }
  await select.selectOption({ label: titles[1] });
  for (const san of ["d4", "d5", "Nf3", "Nf6", "Bf4"])
    await viewer
      .locator(".combined-branches")
      .getByRole("button", { name: new RegExp(`^\\d+[. …]+${san}(?:\\s|$)`) })
      .click();
  await expect(viewer.locator(".combined-comment")).toContainText(
    "Develop the bishop before e3.",
  );
  await viewer.getByRole("button", { name: "Начало репертуара" }).click();
  await expect(branches).toContainText("d4");
  await select.selectOption("");
  await expect(branches).toHaveCount(4);
  console.log("PASS Five source chapters, comments and merged repertoire");

  const exportPath = join(artifacts, "five-chapters-export.pgn");
  await writeFile(
    exportPath,
    await native("knowledge_export", { documentId: imported.id }),
  );
  const roundtrip = await native("knowledge_import", {
    request: {
      title: "Five-chapter roundtrip",
      side: "white",
      pgn: await readFile(exportPath, "utf8"),
    },
  });
  expect(roundtrip.chapters.map((item) => item.title)).toEqual(titles);
  expect(roundtrip.chapters.map((item) => semantic(item.root))).toEqual(
    imported.chapters.map((item) => semantic(item.root)),
  );
  await page.reload();
  await expect(navigation).toBeVisible();
  const reloaded = await native("knowledge_load", { documentId: imported.id });
  expect(reloaded.chapters).toEqual(imported.chapters);
  await openRepertoire();
  await select.selectOption({ label: custom.chapters[0].title });
  await expect(branches).toHaveCount(1);
  await expect(branches).toContainText("g3");
  const board = viewer.locator(".combined-board cg-board");
  await expect
    .poll(() =>
      board.locator("piece.white.knight").evaluateAll((nodes) =>
        nodes.some((node) => {
          const square = node.getBoundingClientRect();
          const box = node.closest("cg-board").getBoundingClientRect();
          return (
            Math.abs(
              (square.x + square.width / 2 - box.x) / box.width - 5.5 / 8,
            ) < 0.02 &&
            Math.abs(
              (square.y + square.height / 2 - box.y) / box.height - 5.5 / 8,
            ) < 0.02
          );
        }),
      ),
    )
    .toBe(true);
  const box = await board.boundingBox();
  for (const rank of [6.5, 5.5])
    await page.mouse.click(
      box.x + (6.5 * box.width) / 8,
      box.y + (rank * box.height) / 8,
    );
  await expect(viewer.locator(".combined-comment")).toContainText(
    "Prepare Bg2 from this exact position.",
  );
  console.log(
    "PASS PGN roundtrip, reload and Chessground move from a custom FEN",
  );
  await select.selectOption({ label: titles[3] });
  await expect(branches).toContainText("e4");
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 960 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await expect(board).toBeVisible();
      await page.screenshot({
        path: join(artifacts, `named-chapter-${theme}-${width}.png`),
      });
    }
  }
  expect(errors).toEqual([]);
} catch (error) {
  await page
    .screenshot({ path: join(artifacts, "multichapter-failure.png") })
    .catch(() => {});
  throw error;
} finally {
  await browser.close();
}
