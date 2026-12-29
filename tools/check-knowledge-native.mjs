process.env.CHESSPUSH_TEST_SCRIPT ??= "tests/knowledge-native.mjs";
await import("./check-isolated-native.mjs");
