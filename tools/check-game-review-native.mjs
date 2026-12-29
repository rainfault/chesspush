process.env.CHESSPUSH_TEST_SCRIPT ??= process.argv.includes("--studio")
  ? "tests/review-studio-native.mjs"
  : process.argv.includes("--engine")
    ? "tests/review-engine-native.mjs"
    : "tests/game-review-native.mjs";
await import("./check-isolated-native.mjs");
