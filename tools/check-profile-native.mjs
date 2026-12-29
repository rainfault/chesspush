// Restores only the disposable profile created by the native runner.
process.env.CHESSPUSH_TEST_SCRIPT ??= "tests/profile-native.mjs";
await import("./check-isolated-native.mjs");
