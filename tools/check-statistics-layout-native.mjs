// Use the existing disposable native-profile lifecycle.
process.env.CHESSPUSH_TEST_SCRIPT ??= "tests/statistics-layout-native.mjs";
await import("./check-isolated-native.mjs");
